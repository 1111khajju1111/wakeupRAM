package com.wakeupram.app

import android.Manifest
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Optional recording of the user's side of a voice call: AAC in an MPEG-4
 * container, i.e. a genuine .m4a. Files stay in the app's private storage,
 * are excluded from backup, and disappear when the app is uninstalled.
 * Nothing here can upload anything. Each account has its own folder, so
 * signing in as someone else on a shared phone doesn't reveal them.
 *
 * Android limit: two clients can't always share the microphone. While speech
 * recognition listens, some phones feed the recorder silence. See
 * docs/ANDROID.md.
 */
@CapacitorPlugin(
    name = "CallRecorderNative",
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")],
)
class CallRecorderNativePlugin : Plugin() {
    private var recorder: MediaRecorder? = null
    private var output: File? = null
    private var paused = false

    /** The signed-in account's folder, or null after rejecting the call. */
    private fun directory(call: PluginCall): File? {
        val owner = call.getString("owner").orEmpty()
        if (!OWNER.matches(owner)) {
            call.reject("Missing account id")
            return null
        }
        return File(File(context.filesDir, DIRECTORY), owner)
    }

    @PluginMethod
    fun start(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphoneCallback")
        } else {
            begin(call)
        }
    }

    @PermissionCallback
    private fun microphoneCallback(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            begin(call)
        } else {
            call.reject("Microphone permission was denied", "PERMISSION_DENIED")
        }
    }

    @Synchronized
    private fun begin(call: PluginCall) {
        if (recorder != null) {
            call.reject("Already recording", "ALREADY_RECORDING")
            return
        }
        val directory = directory(call) ?: return
        if (!directory.isDirectory && !directory.mkdirs()) {
            call.reject("Couldn't create the recordings folder", "STORAGE")
            return
        }
        val name = SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.US).format(Date())
        val file = File(directory, "$name.m4a")
        val fresh = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(context)
        } else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }
        try {
            fresh.apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioSamplingRate(44_100)
                setAudioEncodingBitRate(96_000)
                setOutputFile(file.absolutePath)
                prepare()
                start()
            }
        } catch (e: Exception) { // IOException, IllegalStateException, RuntimeException by device
            fresh.release()
            file.delete()
            call.reject("Couldn't start recording", "START_FAILED", e)
            return
        }
        recorder = fresh
        output = file
        paused = false
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        val file = finish()
        val details = file?.let(::describe)
        if (file == null || details == null) {
            file?.delete()
            call.reject("No usable audio was captured", "EMPTY")
        } else {
            call.resolve(details)
        }
    }

    /** Stops and releases. Null if nothing was recording or no audio arrived
     * (MediaRecorder.stop throws when called before the first frame). */
    @Synchronized
    private fun finish(): File? {
        val active = recorder ?: return null
        val file = output
        recorder = null
        output = null
        return try {
            active.stop()
            file
        } catch (e: RuntimeException) {
            file?.delete()
            null
        } finally {
            active.release()
        }
    }

    /** Opens the finished file the way a player would, so a file that can't
     * be played is never reported as saved. */
    private fun describe(file: File): JSObject? {
        val retriever = MediaMetadataRetriever()
        val durationMs = try {
            retriever.setDataSource(file.absolutePath)
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
        } catch (e: RuntimeException) {
            null
        } finally {
            retriever.release()
        }
        if (durationMs == null || durationMs <= 0) return null
        return JSObject()
            .put("name", file.name)
            .put("path", file.absolutePath)
            .put("durationSeconds", Math.round(durationMs / 1000.0))
            .put("sizeBytes", file.length())
    }

    @PluginMethod
    fun list(call: PluginCall) {
        val directory = directory(call) ?: return
        val current = output
        val files = directory.listFiles { file -> file.extension == "m4a" && file != current }.orEmpty()
        val recordings = JSArray()
        files.sortedByDescending { it.name }.mapNotNull(::describe).forEach { recordings.put(it) }
        call.resolve(JSObject().put("recordings", recordings))
    }

    @PluginMethod
    fun delete(call: PluginCall) {
        val directory = directory(call) ?: return
        val name = call.getString("name").orEmpty()
        val file = File(directory, name)
        // The name comes from the web layer: keep it inside our folder.
        if (!name.endsWith(".m4a") || file.canonicalFile.parentFile != directory.canonicalFile) {
            call.reject("Invalid recording name")
            return
        }
        if (file.exists() && !file.delete()) {
            call.reject("Couldn't delete the recording", "STORAGE")
            return
        }
        call.resolve()
    }

    @PluginMethod
    fun deleteAll(call: PluginCall) {
        val directory = directory(call) ?: return
        finish()
        directory.deleteRecursively()
        call.resolve()
    }

    /** No hidden recording: leaving the app pauses it. (Android silences a
     * background app's microphone anyway.) */
    @Synchronized
    override fun handleOnPause() {
        if (recorder != null && !paused) {
            paused = runCatching { recorder?.pause() }.isSuccess
        }
    }

    @Synchronized
    override fun handleOnResume() {
        if (recorder != null && paused) {
            runCatching { recorder?.resume() }
            paused = false
        }
    }

    override fun handleOnDestroy() {
        finish()
    }

    private companion object {
        const val DIRECTORY = "call_recordings"
        val OWNER = Regex("[0-9a-f-]{36}")
    }
}
