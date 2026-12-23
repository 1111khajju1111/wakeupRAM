package com.wakeupram.app.voice

import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Runs recordings through the same classes the phone uses, with the real
 * models. Skipped unless told where they are, because it needs sherpa-onnx's
 * desktop library. How to run it: docs/VOICE.md.
 */
class RealModelsTest {
    private val models = System.getProperty("voice.models")
    private val recordings = System.getProperty("voice.recordings")

    private fun read(file: File): FloatArray {
        val shorts = ByteBuffer.wrap(file.readBytes(), 44, (file.length() - 44).toInt()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        return FloatArray(shorts.remaining()) { shorts.get() / 32768f }
    }

    private class Heard { var wakes = 0; val utterances = ArrayList<Utterance>() }

    private fun run(speech: SpeechModels, samples: FloatArray, level: Sensitivity): Heard {
        val heard = Heard()
        val detector = speech.WakeDetector(level)
        speech.resetSpeech()
        val pipeline = VoicePipeline(speech::speechProbability, object : VoicePipeline.Listener {
            override fun onWake() { heard.wakes++ }
            override fun onLevel(level: Float) = Unit
            override fun onUtterance(utterance: Utterance) { heard.utterances += utterance }
        })
        pipeline.wakeDetector = detector::accept
        val padded = samples + FloatArray(2 * SAMPLE_RATE)
        for (at in 0..padded.size - FRAME step FRAME) pipeline.accept(padded.copyOfRange(at, at + FRAME))
        detector.release()
        return heard
    }

    @Test
    fun wakeWordAndVoiceMatchingOnRecordings() {
        assumeTrue(models != null && recordings != null)
        val speech = SpeechModels(null, models)
        val files = { folder: String -> File(recordings, folder).listFiles()!!.sorted() }
        for (level in Sensitivity.entries) {
            val hits = files("pos").filterNot { it.name.contains("_3_") }.map { run(speech, read(it), level) }
            val wrong = files("neg").count { run(speech, read(it), level).wakes > 0 }
            val names = files("pos").filterNot { it.name.contains("_3_") }.map { it.name }
            val withCommand = hits.filterIndexed { i, h ->
                h.wakes > 0 && (Regex("v(\\d+)\\.wav").find(names[i])?.let { it.groupValues[1].toInt() % 2 == 1 } ?: !names[i].contains("_0_"))
            }
            println("$level: woke ${hits.count { it.wakes > 0 }}/${hits.size}, false ${wrong}/${files("neg").size}, " +
                "command kept ${withCommand.count { h -> h.utterances.any { it.commandHeard } }}/${withCommand.size}")
        }

        // Enrol 40 voices, then check every voice against every profile.
        val people = (0 until 109 step 3).map { "$it" } + listOf("rohan", "priyamvada")
        val profiles = people.map { p ->
            val enrolment = Enrolment(speech::embed)
            for (name in listOf("e0", "e1", "e2", "t2")) {
                val pipelineOutput = capture(speech, read(File(recordings, "spk/${p}_$name.wav")))
                enrolment.add(pipelineOutput, false)?.let { println("$p $name refused: $it") }
            }
            enrolment.profile(0)
        }
        var accepted = 0; var rejectedOwner = 0; var impostors = 0; var letIn = 0
        val tests = people.map { p -> listOf("t0", "t1").map { capture(speech, read(File(recordings, "spk/${p}_$it.wav"))) } }
        profiles.forEachIndexed { i, profile ->
            tests.forEachIndexed { j, said ->
                said.forEach {
                    val ok = verify(profile, it, Strictness.NORMAL, speech::embed).verdict == Verdict.VERIFIED
                    if (i == j) { if (ok) accepted++ else rejectedOwner++ } else { impostors++; if (ok) letIn++ }
                }
            }
        }
        println("owner accepted $accepted, owner refused $rejectedOwner, strangers let in $letIn of $impostors")
        assertTrue(letIn < impostors / 50)
        assertTrue(rejectedOwner <= accepted / 10)
    }

    /** Attacks: the owner's own command played back, and computer-made voices. */
    @Test
    fun replayedRecordings() {
        assumeTrue(models != null && recordings != null && File(recordings, "rep").isDirectory)
        val speech = SpeechModels(null, models)
        val said = { name: String -> capture(speech, read(File(recordings, "rep/$name.wav"))) }
        val kinds = listOf("good", "phone", "far")
        val limits = listOf(0.86f, 0.88f, 0.90f)
        val passed = kinds.associateWith { 0 }.toMutableMap()
        val noticed = limits.flatMap { l -> kinds.map { l to it } }.associateWith { 0 }.toMutableMap()
        val wronglyRefused = limits.associateWith { 0 }.toMutableMap()
        var sayings = 0; var tried = 0
        for (person in 0 until 109 step 4) for (sentence in 0..1) {
            // Enrolled with the other sentence, then says this one six times.
            val profile = SpeakerProfile((0..3).map { speech.embed(said("${person}_${1 - sentence}_n$it").speech) }, 0)
            val own = (0..5).map { said("${person}_${sentence}_n$it").samples }
            val played = kinds.associateWith { said("${person}_${sentence}_$it") }
            val accepted = kinds.filter { verify(profile, played.getValue(it), Strictness.NORMAL, speech::embed).verdict == Verdict.VERIFIED }
            accepted.forEach { passed[it] = passed.getValue(it) + 1 }
            sayings += own.size; tried++
            for (limit in limits) {
                val guard = ReplayGuard(limit = limit)
                wronglyRefused[limit] = wronglyRefused.getValue(limit) + own.count { guard.seen(it) }
                for (kind in accepted) if (ReplayGuard(guard.stored, limit).seen(played.getValue(kind).samples)) {
                    noticed[limit to kind] = noticed.getValue(limit to kind) + 1
                }
            }
        }
        println("replays tried: $tried of each kind; passed the voice check: $passed; noticed: $noticed")
        println("owner repeating himself, $sayings times; wrongly refused: $wronglyRefused")
        assertTrue(wronglyRefused.getValue(ReplayGuard.SAME_RECORDING) <= sayings / 50)
    }

    @Test
    fun speed() {
        assumeTrue(models != null && recordings != null)
        val start = System.nanoTime()
        val speech = SpeechModels(null, models)
        val since = { from: Long -> (System.nanoTime() - from) / 1e6 }
        println("load wake word and speech detector: %.0f ms".format(since(start)))
        val sample = read(File(recordings, "pos/v1.wav"))
        val first = System.nanoTime(); speech.embed(sample)
        println("load voice model and first check: %.0f ms".format(since(first)))
        val checks = (1..20).map { val t = System.nanoTime(); speech.embed(sample.copyOf(2 * SAMPLE_RATE)); since(t) }.sorted()
        println("voice check, 2 s of speech: median %.0f ms, slowest %.0f ms".format(checks[10], checks.last()))
        val detector = speech.WakeDetector(Sensitivity.NORMAL)
        val long = FloatArray(60 * SAMPLE_RATE) { sample[it % sample.size] }
        val t = System.nanoTime()
        for (at in 0..long.size - FRAME step FRAME) { val f = long.copyOfRange(at, at + FRAME); speech.speechProbability(f); detector.accept(f) }
        println("listening to 60 s of sound: %.0f ms of work (%.1f%% of one core)".format(since(t), since(t) / 600))
        // Time from the end of "Hey Ram." to the detection, in sound.
        val delays = (0 until 109 step 4).mapNotNull { v ->
            val x = read(File(recordings, "pos/v$v.wav")); var end = x.size - 1
            while (end > 0 && kotlin.math.abs(x[end]) < 0.02f) end--
            val d = speech.WakeDetector(Sensitivity.NORMAL); val padded = x + FloatArray(2 * SAMPLE_RATE)
            (0..padded.size - FRAME step FRAME).firstOrNull { d.accept(padded.copyOfRange(it, it + FRAME)) }
                ?.let { (it + FRAME - end) * 1000.0 / SAMPLE_RATE }.also { d.release() }
        }.sorted()
        println("\"Hey Ram\" noticed after its end: median %.0f ms, slowest %.0f ms (%d heard)".format(delays[delays.size / 2], delays.last(), delays.size))
        Runtime.getRuntime().gc()
        println("process memory: " + File("/proc/self/status").readLines().first { it.startsWith("VmRSS") }.substringAfter(":").trim())
    }

    private fun capture(speech: SpeechModels, samples: FloatArray): Utterance {
        var result: Utterance? = null
        speech.resetSpeech()
        val pipeline = VoicePipeline(speech::speechProbability, object : VoicePipeline.Listener {
            override fun onWake() = Unit
            override fun onLevel(level: Float) = Unit
            override fun onUtterance(utterance: Utterance) { if (result == null) result = utterance }
        })
        pipeline.capture()
        val padded = samples + FloatArray(2 * SAMPLE_RATE)
        for (at in 0..padded.size - FRAME step FRAME) pipeline.accept(padded.copyOfRange(at, at + FRAME))
        return result!!
    }
}
