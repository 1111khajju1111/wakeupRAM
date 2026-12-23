package com.wakeupram.app.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Frames are "speech" when their first sample is above zero. */
class VoicePipelineTest {
    private var wakes = 0
    private val heard = ArrayList<Utterance>()
    private val pipeline = VoicePipeline(
        { if (it[0] > 0) 1f else 0f },
        object : VoicePipeline.Listener {
            override fun onWake() { wakes++ }
            override fun onLevel(level: Float) = assertTrue(level in 0f..1f)
            override fun onUtterance(utterance: Utterance) { heard += utterance }
        },
    )

    private fun feed(seconds: Float, value: Float) =
        repeat((seconds * SAMPLE_RATE / FRAME).toInt()) { pipeline.accept(FloatArray(FRAME) { value }) }
    private fun speak(seconds: Float) = feed(seconds, 0.5f)
    private fun silence(seconds: Float) = feed(seconds, -0.001f)
    private fun wake() {
        pipeline.wakeDetector = { true }
        speak(0.04f)
        pipeline.wakeDetector = { false }
    }

    @Test
    fun aCommandEndsAfterAPauseButNotAtAHesitation() {
        pipeline.capture()
        silence(1f); speak(1f); silence(0.5f); speak(1f)
        assertTrue(heard.isEmpty())
        silence(1f)
        assertEquals(1, heard.size)
        assertTrue(heard[0].commandHeard)
        assertEquals(2f, heard[0].speechSeconds, 0.1f)
        assertFalse(pipeline.capturing)
    }

    @Test
    fun silenceGivesUpWithoutACommand() {
        pipeline.capture(waitSeconds = 3f)
        silence(3.1f)
        assertFalse(heard.single().commandHeard)
    }

    @Test
    fun noiseThatNeverStopsIsCutOff() {
        pipeline.capture(maxSeconds = 5f)
        speak(6f)
        assertEquals(1, heard.size)
        assertTrue(heard[0].samples.size <= 5 * SAMPLE_RATE)
    }

    @Test
    fun commandInTheSameBreathKeepsTheWakeWordsForTheVoiceCheck() {
        speak(0.9f); wake()
        assertEquals(1, wakes)
        speak(1.5f); silence(1f)
        assertTrue(heard.single().commandHeard && heard[0].wakeIncluded)
        assertTrue(heard[0].speechSeconds > 2.2f)
    }

    @Test
    fun wakeWordAloneIsReportedQuickly() {
        speak(0.9f); wake(); speak(0.15f); silence(1.3f)
        assertFalse(heard.single().commandHeard)
        assertTrue(heard[0].speechSeconds > 0.6f)
    }

    @Test
    fun aShortCommandIsKeptWhenTheWakeWordIsNoticedLate() {
        speak(1.6f); wake(); silence(1.3f)
        assertTrue(heard.single().commandHeard)
    }

    @Test
    fun nothingIsRecordedWithoutAWakeWordOrACapture() {
        speak(20f); silence(5f)
        assertTrue(heard.isEmpty())
        assertEquals(0, wakes)
    }

    @Test
    fun theSameWakeWordDoesntWakeTwice() {
        speak(0.9f); wake(); silence(1.3f)
        assertEquals(1, heard.size)
        wake()
        assertEquals(1, wakes)
        silence(1.1f); wake()
        assertEquals(2, wakes)
    }

    @Test
    fun cancelDropsTheRecording() {
        pipeline.capture(); speak(1f); pipeline.cancel(); silence(2f)
        assertTrue(heard.isEmpty())
    }
}
