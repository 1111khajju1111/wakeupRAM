package com.wakeupram.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.wakeupram.app.voice.VoiceEngine
import java.util.Locale

/**
 * Speech for voice calls. Android's WebView has no Web Speech API, so without
 * this a call on a phone could only be typed.
 *
 * Events: "partial" {text}, "final" {text}, "error" {reason}, "end" {} after
 * every listening turn, "interrupted" {} when a phone call starts (Android 12+)
 * or the user leaves the app.
 *
 * checkPermissions() and requestPermissions() come from Capacitor's Plugin
 * base class: "prompt" = never asked, "prompt-with-rationale" = denied once,
 * "denied" = Android won't ask again and only Settings can change it.
 */
@CapacitorPlugin(
    name = "VoiceNative",
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")],
)
class VoiceNativePlugin : Plugin() {
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var inCall = false

    private val audio get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    @PluginMethod
    fun availability(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("microphone", context.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE))
                .put("recognition", SpeechRecognizer.isRecognitionAvailable(context)),
        )
    }

    @PluginMethod
    fun openAppSettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    // ---- Call lifetime ----

    // Audio focus can't be used to spot interruptions: the recognizer service
    // and the WebView's own playback both take focus during a normal turn. The
    // audio mode only changes for ringing and for real calls.
    private val modeListener: AudioManager.OnModeChangedListener? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioManager.OnModeChangedListener { mode -> if (mode != AudioManager.MODE_NORMAL) interrupt() }
        } else {
            null
        }

    @PluginMethod
    fun beginCall(call: PluginCall) = onMain(call) {
        if (audio.mode != AudioManager.MODE_NORMAL) {
            call.reject("Another call is using the microphone", "AUDIO_BUSY")
            return@onMain
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !inCall) {
            modeListener?.let { audio.addOnModeChangedListener(context.mainExecutor, it) }
        }
        if (!inCall) VoiceEngine.pause()
        inCall = true
        call.resolve()
    }

    /** Releases the microphone, the voice and the listener. Safe to call twice. */
    @PluginMethod
    fun endCall(call: PluginCall) = onMain(call) {
        tearDown()
        call.resolve()
    }

    private fun tearDown() {
        if (inCall && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            modeListener?.let(audio::removeOnModeChangedListener)
        }
        if (inCall) VoiceEngine.resume(context)
        inCall = false
        cancelListening()
        tts?.stop()
    }

    private fun interrupt() {
        if (!inCall) return
        cancelListening()
        tts?.stop()
        notifyListeners("interrupted", JSObject())
    }

    // ---- Speech to text ----

    @PluginMethod
    fun startListening(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "listenCallback")
        } else {
            listen(call)
        }
    }

    @PermissionCallback
    private fun listenCallback(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            listen(call)
        } else {
            call.reject("Microphone permission was denied", "permission_denied")
        }
    }

    private fun listen(call: PluginCall) = onMain(call) {
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            call.reject("No speech recognition service on this phone", "unavailable")
            return@onMain
        }
        cancelListening()
        val fresh = SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = fresh
        fresh.setRecognitionListener(Listener(fresh))
        fresh.startListening(recognitionIntent(call.getString("language") ?: "en"))
        call.resolve()
    }

    private fun recognitionIntent(language: String): Intent {
        val primary = if (language == "en") "en-IN" else "te-IN"
        return Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, primary)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
            if (language == "mixed" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                // Android 14+: let the recognizer switch language mid-sentence.
                putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED)
                putStringArrayListExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, arrayListOf("te-IN", "en-IN"),
                )
            }
        }
    }

    @PluginMethod
    fun stopListening(call: PluginCall) = onMain(call) {
        cancelListening()
        call.resolve()
    }

    private fun cancelListening() {
        val active = recognizer ?: return
        recognizer = null // first, so late callbacks from it are ignored
        active.cancel()
        active.destroy()
    }

    /** Only the listener of the current recognizer may speak. */
    private inner class Listener(private val owner: SpeechRecognizer) : RecognitionListener {
        private fun emit(event: String, data: JSObject) {
            if (recognizer === owner) notifyListeners(event, data)
        }

        private fun finishTurn() {
            if (recognizer !== owner) return
            recognizer = null
            owner.destroy()
            notifyListeners("end", JSObject())
        }

        private fun best(results: Bundle?): String =
            results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()

        override fun onPartialResults(partialResults: Bundle?) {
            val text = best(partialResults)
            if (text.isNotEmpty()) emit("partial", JSObject().put("text", text))
        }

        override fun onResults(results: Bundle?) {
            val text = best(results)
            if (text.isNotEmpty()) emit("final", JSObject().put("text", text))
            finishTurn()
        }

        override fun onError(error: Int) {
            emit("error", JSObject().put("reason", reason(error)))
            finishTurn()
        }

        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }

    /** Same names as SpeechErrorReason in src/services/speech.ts. */
    private fun reason(error: Int): String = when (error) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "permission_denied"
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> "network"
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no_speech"
        SpeechRecognizer.ERROR_AUDIO -> "audio_capture"
        else -> "unknown"
    }

    // ---- Text to speech: fallback when the server voice is unavailable ----

    @PluginMethod
    fun speak(call: PluginCall) = onMain(call) {
        val text = call.getString("text").orEmpty()
        val locale = if (call.getString("language") == "en") Locale("en", "IN") else Locale("te", "IN")
        withTts { engine ->
            if (engine == null || engine.setLanguage(locale) < TextToSpeech.LANG_AVAILABLE) {
                call.reject("No voice installed for this language", "UNAVAILABLE")
                return@withTts
            }
            engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                private fun done(failed: Boolean) {
                    if (failed) call.reject("Speech failed", "FAILED") else call.resolve()
                }

                override fun onStart(utteranceId: String?) = Unit
                override fun onDone(utteranceId: String?) = done(failed = false)
                override fun onStop(utteranceId: String?, interrupted: Boolean) = done(failed = false)

                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) = done(failed = true)
                override fun onError(utteranceId: String?, errorCode: Int) = done(failed = true)
            })
            val spoken = text.take(TextToSpeech.getMaxSpeechInputLength())
            if (engine.speak(spoken, TextToSpeech.QUEUE_FLUSH, null, call.callbackId) != TextToSpeech.SUCCESS) {
                call.reject("Speech failed", "FAILED")
            }
        }
    }

    @PluginMethod
    fun stopSpeaking(call: PluginCall) = onMain(call) {
        tts?.stop()
        call.resolve()
    }

    private fun withTts(use: (TextToSpeech?) -> Unit) {
        tts?.let { return use(it) }
        var engine: TextToSpeech? = null
        engine = TextToSpeech(context) { status ->
            bridge.executeOnMainThread {
                tts = if (status == TextToSpeech.SUCCESS) engine else null
                use(tts)
            }
        }
    }

    // ---- Lifecycle ----

    /** SpeechRecognizer may only be used from the main thread. */
    private fun onMain(call: PluginCall, block: () -> Unit) {
        bridge.executeOnMainThread {
            try {
                block()
            } catch (e: RuntimeException) {
                call.reject("Voice is unavailable", "unknown", e)
            }
        }
    }

    /** The microphone never stays open behind another app or a locked screen. */
    override fun handleOnStop() = interrupt()

    override fun handleOnDestroy() {
        tearDown()
        tts?.shutdown()
        tts = null
    }
}
