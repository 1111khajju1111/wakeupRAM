package com.wakeupram.app.voice

import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt

/** One thing somebody said. Held in memory only, and only until it is used. */
class Utterance(
    val samples: FloatArray,
    /** The parts with speech in them, for checking whose voice it is. */
    val speech: FloatArray,
    private val noise: FloatArray,
    val wakeIncluded: Boolean,
    /** False when "Hey Ram" was followed by silence. True can still mean a
     * few stray sounds: what was said decides. */
    val commandHeard: Boolean,
) {
    val speechSeconds get() = speech.size.toFloat() / SAMPLE_RATE

    /** Share of samples at full scale. */
    val clipped get() = if (speech.isEmpty()) 0f else speech.count { it >= 0.99f || it <= -0.99f }.toFloat() / speech.size

    /** How far the voice stands above the background, in dB. */
    val signalToNoise get() = 20 * log10(max(rms(speech), 1e-6f) / max(rms(noise), 1e-6f))
}

fun rms(samples: FloatArray): Float =
    if (samples.isEmpty()) 0f else sqrt(samples.fold(0.0) { sum, v -> sum + v * v } / samples.size).toFloat()

/**
 * Turns a stream of 32 ms frames into "somebody said Hey Ram" and finished
 * commands. Knows nothing about Android, so recordings can be run through it
 * in a test.
 */
class VoicePipeline(
    private val speechProbability: (FloatArray) -> Float,
    private val listener: Listener,
) {
    interface Listener {
        fun onWake()
        fun onLevel(level: Float)
        fun onUtterance(utterance: Utterance)
    }

    /** Null when not waiting for "Hey Ram". */
    var wakeDetector: ((FloatArray) -> Boolean)? = null
    val capturing get() = capture != null

    private val preRoll = ArrayDeque<Pair<FloatArray, Boolean>>()
    private var capture: Capture? = null
    /** Just after a command its echo, or Ram's first words, mustn't wake him again. */
    private var restFrames = 0

    private class Capture(val wake: Boolean, val startFrames: Int, val maxFrames: Int) {
        val frames = ArrayList<Pair<FloatArray, Boolean>>()
        var sinceStart = 0
        var speechFrames = 0
        var silentFrames = 0
    }

    /** Starts listening for one command. */
    fun capture(waitSeconds: Float = 6f, maxSeconds: Float = 15f) {
        capture = Capture(wake = false, startFrames = frames(waitSeconds), maxFrames = frames(maxSeconds))
    }

    fun cancel() {
        capture = null
        preRoll.clear()
    }

    fun accept(frame: FloatArray) {
        val isSpeech = speechProbability(frame) >= SPEECH
        val current = capture
        if (current == null) {
            preRoll.addLast(frame to isSpeech)
            if (preRoll.size > PRE_ROLL) preRoll.removeFirst()
            val woke = wakeDetector?.invoke(frame) == true
            if (restFrames > 0) restFrames-- else if (woke) beginAfterWake()
            return
        }
        current.frames += frame to isSpeech
        current.sinceStart++
        listener.onLevel((rms(frame) * 6).coerceAtMost(1f))

        // The end of "Ram" is still sounding when the detector fires.
        if (current.wake && current.sinceStart <= WAKE_TAIL) return
        if (isSpeech) {
            current.speechFrames++
            current.silentFrames = 0
        } else {
            current.silentFrames++
        }
        // The detector can fire late, when a short command is already over, so
        // more speech than "Hey Ram" needs also counts as a command.
        val heard = current.speechFrames >= MIN_SPEECH ||
            (current.wake && current.frames.count { it.second } >= MORE_THAN_WAKE)
        val finished = when {
            current.sinceStart >= current.maxFrames -> true
            heard -> current.silentFrames >= END_SILENCE
            else -> current.silentFrames >= current.startFrames
        }
        if (finished) finish(current, heard)
    }

    private fun beginAfterWake() {
        val started = Capture(wake = true, startFrames = frames(1.1f), maxFrames = frames(15f))
        // The wake words belong to the recording: the voice check needs them,
        // and it must judge the same audio the command came from.
        started.frames += preRoll
        preRoll.clear()
        capture = started
        listener.onWake()
    }

    private fun finish(done: Capture, heard: Boolean) {
        capture = null
        restFrames = REST
        listener.onUtterance(
            Utterance(
                samples = join(done.frames.map { it.first }),
                speech = join(done.frames.filter { it.second }.map { it.first }),
                noise = join(done.frames.filterNot { it.second }.map { it.first }),
                wakeIncluded = done.wake,
                commandHeard = heard,
            ),
        )
    }

    companion object {
        private const val SPEECH = 0.5f
        private fun frames(seconds: Float) = (seconds * SAMPLE_RATE / FRAME).toInt()
        private val PRE_ROLL = frames(1.8f)
        private val WAKE_TAIL = frames(0.2f)
        private val REST = frames(1f)
        private val MORE_THAN_WAKE = frames(1.1f)
        private val MIN_SPEECH = frames(0.2f)
        private val END_SILENCE = frames(0.9f)

        fun join(frames: List<FloatArray>): FloatArray {
            val all = FloatArray(frames.sumOf { it.size })
            var at = 0
            for (frame in frames) {
                frame.copyInto(all, at)
                at += frame.size
            }
            return all
        }
    }
}
