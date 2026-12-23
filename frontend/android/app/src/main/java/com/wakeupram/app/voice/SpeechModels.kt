package com.wakeupram.app.voice

import android.content.res.AssetManager
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractor
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractorConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import kotlin.math.sqrt

const val SAMPLE_RATE = 16_000
const val FRAME = 512 // 32 ms, the size Silero VAD works in

/** How readily "Hey Ram" is recognised: more hits also means more false ones. */
enum class Sensitivity(private val boost: Float, private val threshold: Float, private val variants: List<String>) {
    LOW(1.0f, 0.25f, CORE),
    NORMAL(1.5f, 0.15f, CORE),
    HIGH(2.0f, 0.1f, CORE + listOf("HH EY1 R AE1 M", "HH IY1 R AH1 M")),
    ;

    /** sherpa-onnx's keyword format, "/" between entries. */
    val keywords: String get() = variants.joinToString("/") { "$it :$boost #$threshold @HEY_RAM" }

    companion object {
        fun of(name: String?) = entries.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: NORMAL
    }
}

// The model has no entry for an Indian "Hey", whose vowel doesn't glide. It
// hears that as IY1, so both are listed. Measured in docs/VOICE.md.
private val CORE = listOf("HH EY1 R AA1 M", "HH IY1 R AA1 M")

/**
 * The three open models that run on the phone. Nothing here uses the network.
 * Hold [audio] while using the wake detector or the speech detector.
 *
 * @param assets null reads [root] as a folder, which the JVM tests do.
 */
class SpeechModels(assets: AssetManager?, root: String = "voice") {
    private val vad = Vad(
        assets,
        VadModelConfig(
            sileroVadModelConfig = SileroVadModelConfig(model = "$root/silero_vad.onnx", windowSize = FRAME),
            sampleRate = SAMPLE_RATE,
            numThreads = 1,
        ),
    )
    private val spotter = KeywordSpotter(
        assets,
        KeywordSpotterConfig(
            featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
            modelConfig = OnlineModelConfig(
                transducer = OnlineTransducerModelConfig(
                    encoder = "$root/kws-encoder.int8.onnx",
                    decoder = "$root/kws-decoder.onnx",
                    joiner = "$root/kws-joiner.int8.onnx",
                ),
                tokens = "$root/kws-tokens.txt",
                numThreads = 1,
            ),
            keywordsFile = "$root/kws-keywords.txt",
        ),
    )
    private val extractor by lazy {
        SpeakerEmbeddingExtractor(assets, SpeakerEmbeddingExtractorConfig(model = "$root/speaker.onnx", numThreads = 2))
    }

    /** Held by whoever is using the spotter and the VAD. */
    val audio = Any()
    private val embedding = Any()

    /** 0..1 that this 32 ms frame holds speech. */
    fun speechProbability(frame: FloatArray): Float = vad.compute(frame)

    fun resetSpeech() = vad.reset()

    inner class WakeDetector(sensitivity: Sensitivity) {
        private val stream: OnlineStream = spotter.createStream(sensitivity.keywords)

        fun accept(samples: FloatArray): Boolean {
            stream.acceptWaveform(samples, SAMPLE_RATE)
            var heard = false
            while (spotter.isReady(stream)) {
                spotter.decode(stream)
                if (spotter.getResult(stream).keyword.isNotBlank()) {
                    heard = true
                    spotter.reset(stream)
                }
            }
            return heard
        }

        fun release() = stream.release()
    }

    /** True if "Hey Ram" is heard in a finished recording. */
    fun containsWakeWord(samples: FloatArray, sensitivity: Sensitivity): Boolean {
        val detector = WakeDetector(sensitivity)
        try {
            return detector.accept(samples) || detector.accept(FloatArray(SAMPLE_RATE / 2))
        } finally {
            detector.release()
        }
    }

    /** A voice's fingerprint, scaled to length 1. Separate from the audio
     * thread's models, so it can run while listening goes on. */
    fun embed(speech: FloatArray): FloatArray = synchronized(embedding) {
        val stream = extractor.createStream()
        try {
            stream.acceptWaveform(speech, SAMPLE_RATE)
            stream.inputFinished()
            normalized(extractor.compute(stream))
        } finally {
            stream.release()
        }
    }
}

fun normalized(vector: FloatArray): FloatArray {
    val length = sqrt(vector.fold(0.0) { sum, v -> sum + v * v }).toFloat()
    return if (length == 0f) vector else FloatArray(vector.size) { vector[it] / length }
}
