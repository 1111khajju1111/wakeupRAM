package com.wakeupram.app.voice

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeakerProfileTest {
    private val mine = floatArrayOf(1f, 0f, 0f)
    private val alike = normalized(floatArrayOf(1f, 0.2f, 0f))
    private val stranger = normalized(floatArrayOf(0.3f, 1f, 0f))
    private val profile = SpeakerProfile(listOf(mine, alike, mine, alike), 5L)

    private fun said(seconds: Float = 2f, level: Float = 0.3f, noise: Float = 0.001f) = Utterance(
        samples = FloatArray(10),
        speech = FloatArray((seconds * SAMPLE_RATE).toInt()) { level },
        noise = FloatArray(1000) { noise },
        wakeIncluded = true,
        commandHeard = true,
    )

    @Test
    fun ownerPassesStrangerDoesNot() {
        assertEquals(Verdict.VERIFIED, verify(profile, said(), Strictness.STRICT) { alike }.verdict)
        assertEquals(Verdict.UNKNOWN, verify(profile, said(), Strictness.RELAXED) { stranger }.verdict)
        assertEquals(Verdict.NOT_ENROLLED, verify(null, said(), Strictness.NORMAL) { mine }.verdict)
        assertEquals(Verdict.TOO_SHORT, verify(profile, said(0.3f), Strictness.NORMAL) { mine }.verdict)
    }

    @Test
    fun aBrokenEmbeddingIsRefused() {
        assertEquals(Verdict.UNKNOWN, verify(profile, said(), Strictness.RELAXED) { FloatArray(3) }.verdict)
        assertEquals(Verdict.UNKNOWN, verify(profile, said(), Strictness.RELAXED) { FloatArray(3) { Float.NaN } }.verdict)
    }

    @Test
    fun thresholdStaysInTheMeasuredRange() {
        assertEquals(SpeakerProfile.HIGHEST, profile.threshold(Strictness.NORMAL), 1e-6f)
        val erratic = SpeakerProfile(listOf(mine, stranger, floatArrayOf(0f, 0f, 1f), mine), 0)
        assertEquals(SpeakerProfile.LOWEST, erratic.threshold(Strictness.NORMAL), 1e-6f)
        assertTrue(profile.threshold(Strictness.STRICT) > profile.threshold(Strictness.RELAXED))
    }

    @Test
    fun profileSurvivesStorageAndOldVersionsAreDropped() {
        val copy = SpeakerProfile.fromJson(profile.toJson())!!
        assertEquals(profile.score(stranger), copy.score(stranger), 1e-5f)
        assertEquals(5L, copy.createdAt)
        assertNull(SpeakerProfile.fromJson(profile.toJson().replace("\"version\":1", "\"version\":0")))
    }

    @Test
    fun enrolmentRefusesPoorSamplesAndOtherVoices() {
        var next = mine
        val enrolment = Enrolment { next }
        assertEquals("too_short", enrolment.add(said(0.5f), true))
        assertEquals("too_loud", enrolment.add(said(level = 1f), true))
        assertEquals("noisy", enrolment.add(said(noise = 0.2f), true))
        assertNull(enrolment.add(said(), true))
        next = stranger
        assertEquals("different_voice", enrolment.add(said(), true))
        next = alike
        repeat(2) { assertNull(enrolment.add(said(), false)) }
        assertNull(enrolment.profile(0))
        assertNull(enrolment.add(said(), true))
        assertNotNull(enrolment.profile(0))
        assertEquals(2, enrolment.wakeSamples)
        assertEquals(Sensitivity.NORMAL to 2, enrolment.wakeSensitivity { _, level -> level >= Sensitivity.NORMAL })
        assertEquals(Sensitivity.HIGH to 0, enrolment.wakeSensitivity { _, _ -> false })
    }

    @Test
    fun strangersAreSlowedDownButTheBlockWearsOff() {
        val limiter = AttemptLimiter()
        repeat(4) { limiter.record(1000L + it) }
        assertFalse(limiter.blocked(2000))
        limiter.record(2000)
        assertTrue(limiter.blocked(2000))
        assertFalse(limiter.blocked(2000 + 11 * 60 * 1000L))
        limiter.clear()
        assertFalse(limiter.blocked(2000))
    }
}
