package com.wakeupram.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.wakeupram.app.voice.AttemptLimiter
import com.wakeupram.app.voice.Enrolment
import com.wakeupram.app.voice.ListeningService
import com.wakeupram.app.voice.ProfileStore
import com.wakeupram.app.voice.ReplayGuard
import com.wakeupram.app.voice.SAMPLE_RATE
import com.wakeupram.app.voice.Sensitivity
import com.wakeupram.app.voice.SpeakerProfile
import com.wakeupram.app.voice.Strictness
import com.wakeupram.app.voice.Utterance
import com.wakeupram.app.voice.Verdict
import com.wakeupram.app.voice.VoiceEngine
import com.wakeupram.app.voice.VoicePrefs
import com.wakeupram.app.voice.verify
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.concurrent.thread

/**
 * "Hey Ram", voice commands and the voice profile. Used by
 * src/assistant/native.ts. Events: "wake" {} and "level" {value: 0..1}.
 *
 * The voice check is done here and only its result leaves. The audio leaves
 * only through audio(), which the web layer calls when the user has switched
 * on online recognition.
 */
@CapacitorPlugin(
    name = "HeyRam",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
    ],
)
class HeyRamPlugin : Plugin() {
    private val prefs by lazy { VoicePrefs(context) }
    private val profiles by lazy { ProfileStore(context) }
    private val audioManager by lazy { context.getSystemService(AudioManager::class.java) }
    private var profile: SpeakerProfile? = null
    private var replayGuard: ReplayGuard? = null
    private var enrolment: Enrolment? = null
    private var recognizer: SpeechRecognizer? = null
    private var inFront = false

    override fun load() {
        profile = prefs.userId?.let(profiles::load)
        VoiceEngine.observer = object : VoiceEngine.Observer {
            override fun onWake() {
                // In front, the screen answers. Otherwise it has to be brought there.
                if (inFront) notifyListeners("wake", JSObject()) else ListeningService.bringToFront(context)
            }

            override fun onLevel(level: Float) = notifyListeners("level", JSObject().put("value", level.toDouble()))
        }
    }

    override fun handleOnResume() { inFront = true }
    override fun handleOnPause() { inFront = false }

    /** A command belongs to the screen that asked for it. */
    override fun handleOnStop() {
        cancelRecognizer()
        VoiceEngine.cancel()
        releaseFocus()
    }

    override fun handleOnDestroy() {
        cancelRecognizer()
        // The service may go on without a screen. It then opens one when needed.
        val app = context.applicationContext
        VoiceEngine.observer = object : VoiceEngine.Observer {
            override fun onWake() = ListeningService.bringToFront(app)
            override fun onLevel(level: Float) = Unit
        }
    }

    // ---- State and settings ----

    @PluginMethod
    fun status(call: PluginCall) {
        val power = context.getSystemService(PowerManager::class.java)
        call.resolve(
            JSObject()
                .put("modelsInstalled", hasModels())
                .put("handsFree", prefs.handsFree)
                .put("listening", ListeningService.running)
                .put("canOpenOverApps", ListeningService.canOpenOverApps(context))
                .put("batteryUnrestricted", power.isIgnoringBatteryOptimizations(context.packageName))
                .put("enrolled", profile != null)
                .put("enrolledAt", profile?.createdAt)
                .put("verifyVoice", prefs.verifyVoice)
                .put("strictness", prefs.strictness.name.lowercase())
                .put("sensitivity", prefs.sensitivity.name.lowercase())
                .put("challenge", prefs.challenge)
                .put("recentFailures", limiter().recent(System.currentTimeMillis()).size),
        )
    }

    private fun hasModels() = context.assets.list("voice").orEmpty().toList().containsAll(MODEL_FILES)

    /** After sign-in: the profile of the account that is signed in, or none. */
    @PluginMethod
    fun setAccount(call: PluginCall) {
        val userId = call.getString("userId")
        if (userId != prefs.userId) {
            if (prefs.userId != null || userId == null) {
                // Another person, or nobody: nothing may keep listening for the last one.
                ListeningService.stop(context)
                VoiceEngine.cancel()
                VoiceEngine.forget()
                prefs.clear()
            }
            prefs.userId = userId
            enrolment = null
            replayGuard = null
            profile = userId?.let(profiles::load)
            profile?.let { prefs.sensitivity = it.sensitivity }
        }
        call.resolve()
    }

    @PluginMethod
    fun configure(call: PluginCall) {
        call.getBoolean("verifyVoice")?.let { prefs.verifyVoice = it }
        call.getBoolean("challenge")?.let { prefs.challenge = it }
        call.getString("strictness")?.let { prefs.strictness = Strictness.of(it) }
        call.getString("sensitivity")?.let {
            prefs.sensitivity = Sensitivity.of(it)
            if (ListeningService.running) ListeningService.start(context)
        }
        call.resolve()
    }

    @PluginMethod
    fun setHandsFree(call: PluginCall) {
        if (call.getBoolean("enabled", false) != true) {
            prefs.handsFree = false
            ListeningService.stop(context)
            return call.resolve()
        }
        if (!hasModels()) return call.reject("The speech models aren't in this build", "unavailable")
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            return call.reject("Microphone permission is needed", "permission_denied")
        }
        prefs.handsFree = true
        try {
            ListeningService.start(context)
            call.resolve()
        } catch (e: RuntimeException) { // not in the foreground
            call.reject("Android didn't allow listening to start", "unavailable", e)
        }
    }

    // ---- Taking a command ----

    @PluginMethod
    fun listen(call: PluginCall) = onMain(call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            return@onMain call.reject("Microphone permission is needed", "permission_denied")
        }
        takeFocus()
        VoiceEngine.capture(context, call.getFloat("waitSeconds") ?: 6f) { answer(call, it) }
    }

    /** The command said together with "Hey Ram", before this screen opened. */
    @PluginMethod
    fun takeWake(call: PluginCall) = onMain(call) {
        takeFocus()
        VoiceEngine.takeWakeCommand { answer(call, it) }
    }

    @PluginMethod
    fun cancel(call: PluginCall) = onMain(call) {
        VoiceEngine.cancel()
        cancelRecognizer()
        releaseFocus()
        call.resolve()
    }

    private fun answer(call: PluginCall, result: VoiceEngine.Result) {
        releaseFocus()
        when (result) {
            is VoiceEngine.Result.Failed -> call.reject("Couldn't listen", result.reason)
            is VoiceEngine.Result.Heard -> thread(name = "voice-check") {
                val turn = JSObject().put("id", result.id).put("heard", result.utterance.commandHeard)
                call.resolve(turn.put("speaker", check(result.utterance)))
            }
        }
    }

    @Synchronized
    private fun check(utterance: Utterance): JSObject {
        val now = System.currentTimeMillis()
        val limiter = limiter()
        val status = if (!prefs.verifyVoice) {
            "off"
        } else {
            val current = profile
            val result = try {
                val verdict = verify(current, utterance, prefs.strictness, VoiceEngine.models(context)::embed).verdict
                if (verdict == Verdict.VERIFIED && utterance.commandHeard && isReplay(utterance)) Verdict.REPLAYED else verdict
            } catch (_: RuntimeException) {
                Verdict.UNKNOWN // a check that couldn't run is a failed check
            }
            if ((result == Verdict.UNKNOWN || result == Verdict.REPLAYED) && utterance.commandHeard) prefs.failures = limiter.record(now)
            result.name.lowercase()
        }
        return JSObject().put("status", status).put("blocked", limiter.blocked(now))
            .put("checkMs", System.currentTimeMillis() - now)
    }

    private fun isReplay(utterance: Utterance): Boolean {
        val userId = prefs.userId ?: return false
        val guard = replayGuard ?: ReplayGuard(profiles.loadPatterns(userId)).also { replayGuard = it }
        if (guard.seen(utterance.samples)) return true
        try {
            profiles.savePatterns(userId, guard.stored)
        } catch (_: Exception) {
            // Still remembered until the app is closed.
        }
        return false
    }

    private fun limiter() = AttemptLimiter(prefs.failures)

    /** The recording as a WAV file, for online recognition. */
    @PluginMethod
    fun audio(call: PluginCall) {
        val utterance = call.getInt("id")?.let(VoiceEngine::utterance) ?: return call.reject("No such recording", "unavailable")
        call.resolve(JSObject().put("wav", Base64.encodeToString(wav(utterance.samples), Base64.NO_WRAP)))
    }

    private fun pcm(samples: FloatArray): ByteArray {
        val bytes = ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        samples.forEach { bytes.putShort((it * 32767).toInt().coerceIn(-32768, 32767).toShort()) }
        return bytes.array()
    }

    private fun wav(samples: FloatArray): ByteArray {
        val data = pcm(samples)
        return ByteBuffer.allocate(44 + data.size).order(ByteOrder.LITTLE_ENDIAN)
            .put("RIFF".toByteArray()).putInt(36 + data.size).put("WAVEfmt ".toByteArray())
            .putInt(16).putShort(1).putShort(1).putInt(SAMPLE_RATE).putInt(SAMPLE_RATE * 2).putShort(2).putShort(16)
            .put("data".toByteArray()).putInt(data.size).put(data).array()
    }

    @PluginMethod
    fun forget(call: PluginCall) = onMain(call) {
        VoiceEngine.forget()
        call.resolve()
    }

    /** Speech to text by the phone's own recognizer, fed the recording that
     * was just checked. Android 13+; not every recognizer accepts it. */
    @PluginMethod
    fun recognise(call: PluginCall) = onMain(call) {
        val utterance = call.getInt("id")?.let(VoiceEngine::utterance)
        if (utterance == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !SpeechRecognizer.isRecognitionAvailable(context)) {
            return@onMain call.reject("The phone can't recognise this recording", "unavailable")
        }
        cancelRecognizer()
        val (read, write) = ParcelFileDescriptor.createPipe().let { it[0] to it[1] }
        val language = call.getString("language") ?: "mixed"
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (language == "en") "en-IN" else "te-IN")
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, read)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, SAMPLE_RATE)
            if (language == "mixed" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED)
                putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, arrayListOf("te-IN", "en-IN"))
            }
        }
        val active = SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = active
        active.setRecognitionListener(object : RecognitionListener {
            private fun end(action: () -> Unit) {
                if (recognizer !== active) return
                recognizer = null
                active.destroy()
                read.close()
                action()
            }

            override fun onResults(results: Bundle?) = end {
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                // Optional: many recognisers leave it out or send -1.
                val confidence = results?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)?.firstOrNull()?.takeIf { it > 0f }
                call.resolve(JSObject().put("text", text.trim()).put("confidence", confidence?.toDouble()))
            }

            override fun onError(error: Int) = end {
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> call.resolve(JSObject().put("text", ""))
                    else -> call.reject("The phone couldn't recognise this", "unavailable")
                }
            }

            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onPartialResults(partialResults: Bundle?) = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        })
        active.startListening(intent)
        val bytes = pcm(utterance.samples)
        thread(name = "voice-pipe") {
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(write).use { it.write(bytes) }
            } catch (_: java.io.IOException) {
                // The recognizer stopped reading; it reports the outcome itself.
            }
        }
    }

    private fun cancelRecognizer() {
        val active = recognizer ?: return
        recognizer = null
        active.cancel()
        active.destroy()
    }

    // ---- Enrolment ----

    @PluginMethod
    fun enrolBegin(call: PluginCall) {
        if (prefs.userId == null || !hasModels()) return call.reject("Voice setup isn't available", "unavailable")
        enrolment = Enrolment { VoiceEngine.models(context).embed(it) }
        call.resolve()
    }

    /** Records one phrase. Resolves {accepted, problem, count}. */
    @PluginMethod
    fun enrolSample(call: PluginCall) = onMain(call) {
        val current = enrolment ?: return@onMain call.reject("Voice setup hasn't started", "unavailable")
        val hasWakeWord = call.getBoolean("wake", false) == true
        takeFocus()
        VoiceEngine.capture(context, 8f) { result ->
            releaseFocus()
            when (result) {
                is VoiceEngine.Result.Failed -> call.reject("Couldn't listen", result.reason)
                is VoiceEngine.Result.Heard -> thread(name = "voice-enrol") {
                    val problem = current.add(result.utterance, hasWakeWord)
                    call.resolve(JSObject().put("accepted", problem == null).put("problem", problem).put("count", current.count))
                }
            }
        }
    }

    /** Saves the profile. The recordings are dropped here: they were only ever in memory. */
    @PluginMethod
    fun enrolFinish(call: PluginCall) = onMain(call) {
        val current = enrolment
        val userId = prefs.userId
        if (current == null || current.count < SpeakerProfile.MIN_SAMPLES || userId == null) return@onMain call.reject("More samples are needed", "unavailable")
        VoiceEngine.pause() // hands-free listening is using the wake word model
        thread(name = "voice-enrol") {
            try {
                val models = VoiceEngine.models(context)
                val (sensitivity, hits) = synchronized(models.audio) { current.wakeSensitivity(models::containsWakeWord) }
                val finished = current.profile(System.currentTimeMillis(), sensitivity)!!
                profiles.save(userId, finished)
                profile = finished
                prefs.sensitivity = sensitivity
                prefs.verifyVoice = true
                prefs.failures = emptyList()
                enrolment = null
                VoiceEngine.forget()
                call.resolve(
                    JSObject().put("consistency", finished.consistency.toDouble())
                        .put("sensitivity", sensitivity.name.lowercase())
                        .put("wakeHeard", hits).put("wakeTotal", current.wakeSamples),
                )
            } catch (e: Exception) {
                call.reject("The voice profile couldn't be saved", "unavailable", e)
            } finally {
                bridge.executeOnMainThread {
                    VoiceEngine.resume(context)
                    if (ListeningService.running) VoiceEngine.startWake(context, prefs.sensitivity)
                }
            }
        }
    }

    @PluginMethod
    fun enrolCancel(call: PluginCall) = onMain(call) {
        enrolment = null
        VoiceEngine.cancel()
        VoiceEngine.forget()
        call.resolve()
    }

    @PluginMethod
    fun deleteProfile(call: PluginCall) {
        prefs.userId?.let(profiles::delete)
        profile = null
        replayGuard = null
        prefs.failures = emptyList()
        call.resolve()
    }

    // ---- The phone's own unlock ----

    @PluginMethod
    fun authenticate(call: PluginCall) = onMain(call) {
        val prompt = BiometricPrompt(
            activity, ContextCompat.getMainExecutor(context),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    prefs.failures = emptyList()
                    call.resolve(JSObject().put("passed", true))
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    val reason = when (errorCode) {
                        BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL, BiometricPrompt.ERROR_NO_BIOMETRICS -> "no_screen_lock"
                        else -> "refused"
                    }
                    call.resolve(JSObject().put("passed", false).put("reason", reason))
                }
            },
        )
        prompt.authenticate(
            BiometricPrompt.PromptInfo.Builder()
                .setTitle(call.getString("title") ?: context.getString(R.string.voice_unlock_title))
                .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
                .build(),
        )
    }

    // ---- Helpers ----

    /** Music gets quieter while Ram listens, and isn't paused. */
    private var focus: AudioFocusRequest? = null

    private fun takeFocus() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || focus != null) return
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).build())
            .build()
            .also(audioManager::requestAudioFocus)
    }

    @SuppressLint("NewApi") // only ever set on Android 8+
    private fun releaseFocus() {
        focus?.let(audioManager::abandonAudioFocusRequest)
        focus = null
    }

    private fun onMain(call: PluginCall, block: () -> Unit) {
        bridge.executeOnMainThread {
            try {
                block()
            } catch (e: RuntimeException) {
                call.reject("Voice is unavailable", "unavailable", e)
            }
        }
    }

    private companion object {
        val MODEL_FILES = listOf(
            "kws-encoder.int8.onnx", "kws-decoder.onnx", "kws-joiner.int8.onnx", "kws-tokens.txt", "kws-keywords.txt",
            "silero_vad.onnx", "speaker.onnx",
        )
    }
}
