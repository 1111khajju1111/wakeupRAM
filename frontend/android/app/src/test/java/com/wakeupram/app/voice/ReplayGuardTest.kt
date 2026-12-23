package com.wakeupram.app.voice

import kotlin.math.PI
import kotlin.math.sin
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Made-up speech: syllables of random pitch and length. Real recordings are
 * compared in RealModelsTest. */
class ReplayGuardTest {
    private fun sentence(seed: Int): FloatArray {
        val random = Random(seed)
        val out = ArrayList<Float>()
        while (out.size < 2.5 * SAMPLE_RATE) {
            val pitch = random.nextDouble(400.0, 4000.0)
            repeat(random.nextInt(1500, 5000)) { out += (0.4 * sin(2 * PI * pitch * it / SAMPLE_RATE)).toFloat() }
            repeat(random.nextInt(800, 2500)) { out += random.nextFloat() * 0.001f }
        }
        return out.toFloatArray()
    }

    @Test
    fun theSameRecordingIsNoticedQuieterShiftedAndNoisier() {
        val guard = ReplayGuard()
        val said = sentence(1)
        assertFalse(guard.seen(said))
        val random = Random(9)
        val played = FloatArray(700) + FloatArray(said.size) { said[it] * 0.3f + random.nextFloat() * 0.002f }
        assertTrue(guard.seen(played))
    }

    @Test
    fun otherSentencesPassAndOnlySomeAreKept() {
        val guard = ReplayGuard()
        for (seed in 2..60) assertFalse("$seed", guard.seen(sentence(seed)))
        assertEquals(40, guard.stored.size)
        assertFalse("long forgotten", guard.seen(sentence(2)))
    }

    @Test
    fun itRemembersAcrossRestarts() {
        val first = ReplayGuard()
        first.seen(sentence(1))
        assertTrue(ReplayGuard(first.stored).seen(sentence(1)))
    }

    @Test
    fun shortAndSilentSoundsAreLeftAlone() {
        val guard = ReplayGuard()
        repeat(2) {
            assertFalse(guard.seen(sentence(1).copyOf(SAMPLE_RATE)))
            assertFalse(guard.seen(FloatArray(3 * SAMPLE_RATE)))
        }
        assertTrue(guard.stored.isEmpty())
    }
}
