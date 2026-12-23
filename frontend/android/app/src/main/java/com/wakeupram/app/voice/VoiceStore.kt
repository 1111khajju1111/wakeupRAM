package com.wakeupram.app.voice

import android.content.Context
import android.util.Base64
import com.wakeupram.app.Vault
import java.io.File
import java.security.MessageDigest
import org.json.JSONArray

/** Voice settings the phone needs while the web layer isn't running. */
class VoicePrefs(context: Context) {
    private val prefs = context.getSharedPreferences("hey_ram", Context.MODE_PRIVATE)

    /** Whose phone this is. A profile only ever answers for its own account. */
    var userId: String?
        get() = prefs.getString("userId", null)
        set(value) = prefs.edit().putString("userId", value).apply()

    /** The user's choice, which outlives the service being stopped by Android. */
    var handsFree: Boolean
        get() = prefs.getBoolean("handsFree", false)
        set(value) = prefs.edit().putBoolean("handsFree", value).apply()
    var sensitivity: Sensitivity
        get() = Sensitivity.of(prefs.getString("sensitivity", null))
        set(value) = prefs.edit().putString("sensitivity", value.name).apply()
    var strictness: Strictness
        get() = Strictness.of(prefs.getString("strictness", null))
        set(value) = prefs.edit().putString("strictness", value.name).apply()
    var verifyVoice: Boolean
        get() = prefs.getBoolean("verifyVoice", true)
        set(value) = prefs.edit().putBoolean("verifyVoice", value).apply()
    var challenge: Boolean
        get() = prefs.getBoolean("challenge", false)
        set(value) = prefs.edit().putBoolean("challenge", value).apply()
    var failures: List<Long>
        get() = prefs.getString("failures", "").orEmpty().split(",").mapNotNull { it.toLongOrNull() }
        set(value) = prefs.edit().putString("failures", value.joinToString(",")).apply()

    fun clear() = prefs.edit().clear().apply()
}

/**
 * What is kept about each account's voice, encrypted (Vault): the profile, and
 * the patterns ReplayGuard compares with. Not in backups: android:allowBackup
 * is off and the folder is excluded anyway.
 */
class ProfileStore(private val context: Context) {
    private val vault = Vault("wakeupram.voice")

    private fun file(kind: String, userId: String): File {
        val name = MessageDigest.getInstance("SHA-256").digest(userId.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(context.noBackupFilesDir, "$kind-$name")
    }

    private fun write(target: File, plain: ByteArray) {
        val temporary = File(context.noBackupFilesDir, "${target.name}.new")
        temporary.writeBytes(vault.seal(plain))
        check(temporary.renameTo(target)) { "Couldn't store voice data" }
    }

    private fun read(source: File): ByteArray? = if (source.exists()) vault.open(source.readBytes()) else null

    fun save(userId: String, profile: SpeakerProfile) = write(file("voice", userId), profile.toJson().toByteArray())

    /** Null if there is none, or if it can't be read any more: then the user
     * enrols again. Never falls back to "accepted". */
    fun load(userId: String): SpeakerProfile? = try {
        read(file("voice", userId))?.let { SpeakerProfile.fromJson(String(it)) }
    } catch (_: org.json.JSONException) {
        null
    }

    fun savePatterns(userId: String, patterns: List<ByteArray>) {
        val list = JSONArray(patterns.map { Base64.encodeToString(it, Base64.NO_WRAP) })
        write(file("heard", userId), list.toString().toByteArray())
    }

    fun loadPatterns(userId: String): List<ByteArray> = try {
        val list = JSONArray(String(read(file("heard", userId)) ?: return emptyList()))
        List(list.length()) { Base64.decode(list.getString(it), Base64.NO_WRAP) }
    } catch (_: org.json.JSONException) {
        emptyList()
    }

    fun delete(userId: String) {
        file("voice", userId).delete()
        file("heard", userId).delete()
    }
}
