package com.wakeupram.app.voice

import org.json.JSONArray
import org.json.JSONObject

enum class Strictness(val offset: Float) {
    RELAXED(-0.03f), NORMAL(0f), STRICT(0.06f);

    companion object {
        fun of(name: String?) = entries.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: NORMAL
    }
}

/**
 * What enrolment leaves behind: a handful of numbers per sample, from which
 * the recordings can't be played back. It is still personal data, so it stays
 * on the phone, encrypted (ProfileStore).
 */
class SpeakerProfile(
    val samples: List<FloatArray>,
    val createdAt: Long,
    /** What it took to hear this person say "Hey Ram". */
    val sensitivity: Sensitivity = Sensitivity.NORMAL,
) {
    private val centre = centreOf(samples)

    /** -1..1: how alike two voices are. Not a probability. */
    fun score(embedding: FloatArray): Float = dot(centre, normalized(embedding))

    /** The worst match between any one sample and the others. */
    val consistency: Float = samples.indices.minOf { i ->
        val others = samples.filterIndexed { j, _ -> j != i }
        if (others.isEmpty()) 1f else dot(centreOf(others), samples[i])
    }

    /**
     * Set from the person's own samples, inside a range where the model was
     * measured to keep strangers out (docs/VOICE.md). A voice that varies a
     * lot can't push it below that range.
     */
    fun threshold(strictness: Strictness): Float =
        (consistency - 0.10f).coerceIn(LOWEST, HIGHEST) + strictness.offset

    fun toJson(): String = JSONObject()
        .put("version", VERSION)
        .put("createdAt", createdAt)
        .put("sensitivity", sensitivity.name)
        .put("samples", JSONArray(samples.map { s -> JSONArray(s.map { it.toDouble() }) }))
        .toString()

    companion object {
        const val VERSION = 1 // raise when the speaker model changes: old numbers mean nothing to a new one
        const val MIN_SAMPLES = 4
        const val LOWEST = 0.50f
        const val HIGHEST = 0.58f

        fun fromJson(text: String): SpeakerProfile? {
            val json = JSONObject(text)
            if (json.getInt("version") != VERSION) return null
            val samples = json.getJSONArray("samples")
            return SpeakerProfile(
                (0 until samples.length()).map { i ->
                    val s = samples.getJSONArray(i)
                    FloatArray(s.length()) { s.getDouble(it).toFloat() }
                },
                json.getLong("createdAt"),
                Sensitivity.of(json.optString("sensitivity")),
            )
        }
    }
}

fun centreOf(samples: List<FloatArray>): FloatArray =
    normalized(FloatArray(samples.first().size) { i -> samples.sumOf { it[i].toDouble() }.toFloat() })

fun dot(a: FloatArray, b: FloatArray): Float {
    var sum = 0f
    for (i in a.indices) sum += a[i] * b[i]
    return sum
}

enum class Verdict { VERIFIED, UNKNOWN, TOO_SHORT, NOT_ENROLLED, REPLAYED }

class Verification(val verdict: Verdict, val score: Float, val threshold: Float)

/** Anything short of a clear match is refused; nothing is rounded up. */
fun verify(
    profile: SpeakerProfile?,
    utterance: Utterance,
    strictness: Strictness,
    embed: (FloatArray) -> FloatArray,
): Verification {
    if (profile == null) return Verification(Verdict.NOT_ENROLLED, 0f, 0f)
    val threshold = profile.threshold(strictness)
    if (utterance.speechSeconds < MIN_VERIFY_SECONDS) return Verification(Verdict.TOO_SHORT, 0f, threshold)
    val score = profile.score(embed(utterance.speech))
    return Verification(if (score >= threshold) Verdict.VERIFIED else Verdict.UNKNOWN, score, threshold)
}

const val MIN_VERIFY_SECONDS = 0.6f

/** Collects enrolment samples and says what is wrong with a poor one. */
class Enrolment(private val embed: (FloatArray) -> FloatArray) {
    private val embeddings = ArrayList<FloatArray>()
    private val wakeRecordings = ArrayList<FloatArray>()
    val count get() = embeddings.size

    /** Null means accepted. */
    fun add(utterance: Utterance, hasWakeWord: Boolean): String? {
        if (utterance.speechSeconds < 1.0f) return "too_short"
        if (utterance.clipped > 0.01f) return "too_loud"
        if (utterance.signalToNoise < 10) return "noisy"
        val embedding = embed(utterance.speech)
        if (embeddings.isNotEmpty() && dot(centreOf(embeddings), embedding) < SAME_VOICE) {
            return "different_voice"
        }
        embeddings += embedding
        if (hasWakeWord) wakeRecordings += utterance.samples
        return null
    }

    fun profile(now: Long, sensitivity: Sensitivity = Sensitivity.NORMAL): SpeakerProfile? =
        if (embeddings.size < SpeakerProfile.MIN_SAMPLES) null else SpeakerProfile(embeddings.toList(), now, sensitivity)

    /** The least sensitive setting that hears this person every time. */
    fun wakeSensitivity(contains: (FloatArray, Sensitivity) -> Boolean): Pair<Sensitivity, Int> {
        for (level in Sensitivity.entries) {
            val hits = wakeRecordings.count { contains(it, level) }
            if (hits == wakeRecordings.size || level == Sensitivity.HIGH) return level to hits
        }
        error("unreachable")
    }

    val wakeSamples get() = wakeRecordings.size

    private companion object {
        const val SAME_VOICE = 0.45f
    }
}

/**
 * After several strangers' attempts, personal commands need the phone's own
 * unlock for a while. The owner is never locked out: the unlock always works.
 */
class AttemptLimiter(private var failures: List<Long> = emptyList()) {
    fun record(now: Long): List<Long> {
        failures = (recent(now) + now).takeLast(20)
        return failures
    }

    fun clear(): List<Long> {
        failures = emptyList()
        return failures
    }

    fun blocked(now: Long) = recent(now).size >= MAX_FAILURES
    fun recent(now: Long) = failures.filter { now - it in 0 until WINDOW }

    private companion object {
        const val MAX_FAILURES = 5
        const val WINDOW = 10 * 60 * 1000L
    }
}
