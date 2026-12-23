package com.wakeupram.app.voice

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicInteger

/**
 * The app's one microphone for voice commands. "Hey Ram", the command after
 * it and the voice check all read the same stream, so a command is judged by
 * the voice that spoke it.
 *
 * The microphone is open only while hands-free listening is on or a command
 * is being taken, and Android shows its indicator the whole time.
 * Public methods run on the main thread, and so do all callbacks.
 */
object VoiceEngine {
    interface Observer {
        fun onWake()
        fun onLevel(level: Float)
    }

    sealed interface Result {
        class Heard(val id: Int, val utterance: Utterance) : Result
        /** microphone_busy | permission_denied | unavailable | cancelled */
        class Failed(val reason: String) : Result
    }

    private val main = Handler(Looper.getMainLooper())
    private val ids = AtomicInteger()
    private var models: SpeechModels? = null
    private var worker: Worker? = null
    private var pending: ((Result) -> Unit)? = null
    private var waking = false
    private var paused = false
    private var sensitivity = Sensitivity.NORMAL

    var observer: Observer? = null
    /** Tells the service to stop when the microphone can't be used. */
    var onWakeFailed: ((String) -> Unit)? = null

    /** The command after "Hey Ram", waiting for the screen to collect it. */
    private var wakeResult: Result.Heard? = null
    private var wakeResultAt = 0L
    private var wakeInProgress = false
    private val recent = LinkedHashMap<Int, Utterance>()

    val listeningForWake get() = waking && !paused

    @Synchronized
    fun models(context: Context): SpeechModels =
        models ?: SpeechModels(context.applicationContext.assets).also { models = it }

    fun startWake(context: Context, level: Sensitivity) {
        waking = true
        sensitivity = level
        restart(context)
    }

    fun stopWake() {
        waking = false
        if (pending == null) stopWorker() else worker?.wake(null)
    }

    /** Lets a voice call or a recording have the microphone. */
    fun pause() {
        paused = true
        finish(Result.Failed("cancelled"))
        stopWorker()
    }

    fun resume(context: Context) {
        if (!paused) return
        paused = false
        if (waking) restart(context)
    }

    /** Takes one command. */
    fun capture(context: Context, waitSeconds: Float, done: (Result) -> Unit) {
        finish(Result.Failed("cancelled"))
        if (paused) return done(Result.Failed("microphone_busy"))
        wakeResult = null
        wakeInProgress = false
        pending = done
        if (worker == null) restart(context)
        worker?.capture(waitSeconds)
    }

    /** The command that followed "Hey Ram", once it has been said. Fails if
     * there was none in the last seconds. */
    fun takeWakeCommand(done: (Result) -> Unit) {
        val result = wakeResult
        wakeResult = null
        when {
            result != null && SystemClock.elapsedRealtime() - wakeResultAt < 20_000 -> done(result)
            wakeInProgress -> pending = done
            else -> done(Result.Failed("cancelled"))
        }
    }

    fun cancel() {
        wakeInProgress = false
        worker?.cancelCapture()
        finish(Result.Failed("cancelled"))
        if (!waking) stopWorker()
    }

    fun utterance(id: Int): Utterance? = recent[id]

    /** Audio isn't kept once the command is done. */
    fun forget() = recent.clear()

    private fun finish(result: Result) {
        val done = pending ?: return
        pending = null
        done(result)
    }

    private fun restart(context: Context) {
        stopWorker()
        if (!paused) worker = Worker(context.applicationContext, if (waking) sensitivity else null).also { it.start() }
    }

    private fun stopWorker() {
        worker?.quit()
        worker = null
    }

    private fun post(from: Worker, action: () -> Unit) {
        main.post { if (worker === from) action() }
    }

    private class Worker(private val context: Context, private var wakeLevel: Sensitivity?) : Thread("hey-ram") {
        @Volatile private var running = true
        private val commands = java.util.concurrent.ConcurrentLinkedQueue<(VoicePipeline, SpeechModels) -> Unit>()

        fun quit() { running = false }
        fun capture(waitSeconds: Float) { commands += { pipeline, _ -> pipeline.capture(waitSeconds) } }
        fun cancelCapture() { commands += { pipeline, _ -> pipeline.cancel() } }
        fun wake(level: Sensitivity?) { commands += { pipeline, models -> setWake(pipeline, models, level) } }

        private var detector: SpeechModels.WakeDetector? = null
        private fun setWake(pipeline: VoicePipeline, models: SpeechModels, level: Sensitivity?) {
            pipeline.wakeDetector = null
            detector?.release()
            detector = level?.let { models.WakeDetector(it) }
            detector?.let { pipeline.wakeDetector = it::accept }
        }

        private val fromPipeline = object : VoicePipeline.Listener {
            override fun onWake() = post(this@Worker) {
                wakeInProgress = true
                wakeResult = null
                observer?.onWake()
            }

            override fun onLevel(level: Float) = post(this@Worker) { observer?.onLevel(level) }

            override fun onUtterance(utterance: Utterance) = post(this@Worker) {
                // Android hands out pure silence while a call or another app
                // holds the microphone. That isn't the user saying nothing.
                if (utterance.samples.all { it == 0f }) {
                    wakeInProgress = false
                    finish(Result.Failed("microphone_busy"))
                    if (!waking && pending == null) stopWorker()
                    return@post
                }
                val id = ids.incrementAndGet()
                recent[id] = utterance
                while (recent.size > 2) recent.remove(recent.keys.first())
                val result = Result.Heard(id, utterance)
                if (wakeInProgress && pending == null) {
                    wakeResult = result
                    wakeResultAt = SystemClock.elapsedRealtime()
                }
                wakeInProgress = false
                finish(result)
                if (!waking && pending == null) stopWorker()
            }
        }

        private fun fail(reason: String) = post(this) {
            worker = null
            finish(Result.Failed(reason))
            if (waking) onWakeFailed?.invoke(reason)
        }

        @SuppressLint("MissingPermission") // a missing permission ends in fail("permission_denied")
        override fun run() {
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO)
            var record: AudioRecord? = null
            try {
                val models = models(context)
                synchronized(models.audio) {
                    if (!running) return
                    models.resetSpeech()
                    val size = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                    record = AudioRecord(
                        MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(size, SAMPLE_RATE * 2),
                    )
                    val microphone = record!!
                    if (microphone.state != AudioRecord.STATE_INITIALIZED) return fail("microphone_busy")
                    microphone.startRecording()
                    if (microphone.recordingState != AudioRecord.RECORDSTATE_RECORDING) return fail("microphone_busy")

                    val pipeline = VoicePipeline(models::speechProbability, fromPipeline)
                    setWake(pipeline, models, wakeLevel)
                    val buffer = ShortArray(FRAME)
                    while (running) {
                        while (true) (commands.poll() ?: break)(pipeline, models)
                        var filled = 0
                        while (filled < FRAME) {
                            val read = microphone.read(buffer, filled, FRAME - filled)
                            if (read <= 0) return fail("microphone_busy")
                            filled += read
                        }
                        pipeline.accept(FloatArray(FRAME) { buffer[it] / 32768f })
                    }
                }
            } catch (_: SecurityException) {
                fail("permission_denied")
            } catch (_: Exception) { // e.g. the models aren't in this build
                fail("unavailable")
            } catch (_: UnsatisfiedLinkError) {
                fail("unavailable")
            } finally {
                detector?.release()
                record?.release()
            }
        }
    }
}
