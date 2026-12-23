package com.wakeupram.app.voice

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Notices a recording of something that was already said.
 *
 * Nobody says a sentence twice with the same timing to a few hundredths of a
 * second; a recording does. So the rhythm of each private command that passed
 * the voice check is remembered as five coarse loudness curves, and a new one
 * that follows an old one too closely is refused.
 *
 * It can't notice a recording of something Ram never heard, and distance or
 * echo can hide one. Measured in docs/VOICE.md.
 */
class ReplayGuard(stored: List<ByteArray> = emptyList(), private val limit: Float = SAME_RECORDING) {
    private val patterns = ArrayDeque(stored)

    val stored: List<ByteArray> get() = patterns.toList()

    /** True if this repeats an earlier recording. If not, it is remembered. */
    fun seen(samples: FloatArray): Boolean {
        val pattern = patternOf(samples) ?: return false
        if (patterns.any { likeness(it, pattern) >= limit }) return true
        patterns.addLast(pattern)
        while (patterns.size > KEPT) patterns.removeFirst()
        return false
    }

    companion object {
        const val SAME_RECORDING = 0.88f
        private const val KEPT = 40
        private const val BANDS = 5
        private const val MIN_FRAMES = 40 // 1.3 s: shorter sounds are all alike
        private const val MAX_FRAMES = 200

        private val window = FloatArray(FRAME) { (0.5 - 0.5 * cos(2 * PI * it / (FRAME - 1))).toFloat() }
        private val edges = IntArray(BANDS + 1) { // 350 to 4500 Hz: what a phone's speaker keeps
            (350 * (4500.0 / 350).pow(it.toDouble() / BANDS) * FRAME / SAMPLE_RATE).toInt()
        }

        /** Five loudness curves, one byte per 32 ms each, from the first loud
         * moment to the last. Null if too short to tell apart. */
        fun patternOf(samples: FloatArray): ByteArray? {
            val count = samples.size / FRAME
            if (count < MIN_FRAMES) return null
            val energy = Array(count) { bands(samples, it * FRAME) }
            val peak = FloatArray(BANDS) { b -> energy.maxOf { it[b] } }
            if (peak.any { it <= 0f }) return null
            // Measured against each band's own peak, with a floor: that takes
            // out the loudspeaker's tone, the volume and quiet background noise.
            val curves = Array(count) { f -> FloatArray(BANDS) { b -> ln(energy[f][b] / peak[b] + 0.01f) } }
            val loudness = curves.map { it.average() }
            val loud = loudness.max() - 5
            val from = loudness.indexOfFirst { it > loud }
            val to = minOf(loudness.indexOfLast { it > loud }, from + MAX_FRAMES - 1)
            if (to - from + 1 < MIN_FRAMES) return null
            return ByteArray((to - from + 1) * BANDS) { i ->
                // ln(0.01)..ln(1.01) onto -127..127
                ((curves[from + i / BANDS][i % BANDS] + 2.3f) * 55).toInt().coerceIn(-127, 127).toByte()
            }
        }

        /** 1 for the same recording, whatever it was played through. */
        fun likeness(one: ByteArray, two: ByteArray): Float {
            val (short, long) = if (one.size <= two.size) one to two else two to one
            val (n, m) = short.size / BANDS to long.size / BANDS
            val needed = n * 4 / 5
            return (-(n - needed)..(m - needed)).maxOf { lag ->
                val from = maxOf(0, -lag)
                val to = minOf(n, m - lag)
                if (to - from < needed) -1f else correlation(short, long, from, to, lag)
            }
        }

        private fun correlation(a: ByteArray, b: ByteArray, from: Int, to: Int, lag: Int): Float {
            var both = 0.0; var ofA = 0.0; var ofB = 0.0
            for (band in 0 until BANDS) {
                var meanA = 0.0; var meanB = 0.0
                for (f in from until to) { meanA += a[f * BANDS + band]; meanB += b[(f + lag) * BANDS + band] }
                meanA /= (to - from); meanB /= (to - from)
                for (f in from until to) {
                    val u = a[f * BANDS + band] - meanA
                    val v = b[(f + lag) * BANDS + band] - meanB
                    both += u * v; ofA += u * u; ofB += v * v
                }
            }
            return if (ofA == 0.0 || ofB == 0.0) 0f else (both / sqrt(ofA * ofB)).toFloat()
        }

        private fun bands(samples: FloatArray, at: Int): FloatArray {
            val re = FloatArray(FRAME) { samples[at + it] * window[it] }
            val im = FloatArray(FRAME)
            fft(re, im)
            return FloatArray(BANDS) { b ->
                var sum = 0f
                for (k in edges[b] until edges[b + 1]) sum += re[k] * re[k] + im[k] * im[k]
                sum
            }
        }

        private fun fft(re: FloatArray, im: FloatArray) {
            val n = re.size
            var j = 0
            for (i in 1 until n) {
                var bit = n shr 1
                while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
                j = j or bit
                if (i < j) { val r = re[i]; re[i] = re[j]; re[j] = r }
            }
            var size = 2
            while (size <= n) {
                val angle = -2 * PI / size
                for (start in 0 until n step size) {
                    for (k in 0 until size / 2) {
                        val c = cos(angle * k).toFloat(); val s = sin(angle * k).toFloat()
                        val a = start + k; val b = a + size / 2
                        val r = re[b] * c - im[b] * s; val i = re[b] * s + im[b] * c
                        re[b] = re[a] - r; im[b] = im[a] - i
                        re[a] += r; im[a] += i
                    }
                }
                size *= 2
            }
        }
    }
}
