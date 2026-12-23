package com.wakeupram.app

import android.Manifest
import android.app.AlarmManager
import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.AlarmClock
import android.provider.CallLog
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.MediaStore
import android.provider.Settings
import android.telephony.PhoneNumberUtils
import android.telephony.TelephonyManager
import android.view.KeyEvent
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import java.util.Calendar

/**
 * The things Ram can do on the phone: a fixed list, each with its own checked
 * arguments. There is no method that takes an intent, a URL or a command, so
 * neither the web layer nor the language model behind it can do anything else.
 *
 * Every method says what it knows happened. "Opened" means another app was
 * opened, not that it finished the job.
 */
@CapacitorPlugin(
    name = "PhoneActions",
    permissions = [
        Permission(strings = [Manifest.permission.READ_CONTACTS], alias = "contacts"),
        Permission(strings = [Manifest.permission.CALL_PHONE], alias = "calls"),
    ],
)
class PhoneActionsPlugin : Plugin() {
    private val audio by lazy { context.getSystemService(AudioManager::class.java) }
    private val main = Handler(Looper.getMainLooper())

    /** Starts another app's screen, or rejects with NOT_INSTALLED. */
    private fun open(call: PluginCall, intent: Intent, result: JSObject = JSObject()) {
        try {
            activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            call.resolve(result)
        } catch (_: ActivityNotFoundException) {
            call.reject("No app can do this", "NOT_INSTALLED")
        } catch (e: SecurityException) {
            call.reject("Android didn't allow this", "NOT_ALLOWED", e)
        }
    }

    // ---- Apps ----

    @PluginMethod
    fun listApps(call: PluginCall) {
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = JSArray()
        context.packageManager.queryIntentActivities(launcher, 0)
            .filter { it.activityInfo.packageName != context.packageName }
            .distinctBy { it.activityInfo.packageName }
            .forEach {
                apps.put(JSObject().put("label", it.loadLabel(context.packageManager).toString()).put("id", it.activityInfo.packageName))
            }
        call.resolve(JSObject().put("apps", apps))
    }

    /** Opens an app's front page, exactly as its icon would. */
    @PluginMethod
    fun launchApp(call: PluginCall) {
        val intent = call.getString("id")?.let(context.packageManager::getLaunchIntentForPackage)
            ?: return call.reject("That app isn't installed", "NOT_INSTALLED")
        open(call, intent)
    }

    // ---- Music ----

    /** Asks a music app to play something, then reports whether sound really
     * started: {started: true} only if nothing was playing before and
     * something is now. */
    @PluginMethod
    fun playMusic(call: PluginCall) {
        val query = call.getString("query").orEmpty().take(200)
        val app = call.getString("id") ?: return call.reject("No music app", "NOT_INSTALLED")
        val intent = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
            .setPackage(app)
            .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
            .putExtra(SearchManager.QUERY, query)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val alreadyPlaying = audio.isMusicActive
        if (intent.resolveActivity(context.packageManager) == null) {
            return call.reject("That app can't be asked to play something", "UNSUPPORTED")
        }
        try {
            activity.startActivity(intent)
        } catch (e: RuntimeException) {
            return call.reject("That app can't be asked to play something", "UNSUPPORTED", e)
        }
        // If something was already playing, its sound proves nothing.
        if (alreadyPlaying) call.resolve(JSObject().put("started", false).put("known", false)) else waitForMusic(call, 10)
    }

    private fun waitForMusic(call: PluginCall, left: Int) {
        main.postDelayed({
            when {
                audio.isMusicActive -> call.resolve(JSObject().put("started", true).put("known", true))
                left > 1 -> waitForMusic(call, left - 1)
                else -> call.resolve(JSObject().put("started", false).put("known", true))
            }
        }, 1000)
    }

    /** Presses a media key, like a headset button. {playing} is checked afterwards. */
    @PluginMethod
    fun mediaKey(call: PluginCall) {
        val key = when (call.getString("action")) {
            "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            else -> return call.reject("Unknown action")
        }
        val before = audio.isMusicActive
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, key))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, key))
        main.postDelayed({ call.resolve(JSObject().put("before", before).put("playing", audio.isMusicActive)) }, 1500)
    }

    @PluginMethod
    fun musicState(call: PluginCall) = call.resolve(JSObject().put("playing", audio.isMusicActive))

    @PluginMethod
    fun setVolume(call: PluginCall) {
        val stream = AudioManager.STREAM_MUSIC
        val top = audio.getStreamMaxVolume(stream)
        val now = audio.getStreamVolume(stream)
        val step = maxOf(1, top / 7)
        val percent = call.getInt("percent")
        val target = when {
            percent != null -> Math.round(top * percent.coerceIn(0, 100) / 100f)
            call.getString("direction") == "up" -> now + step
            call.getString("direction") == "down" -> now - step
            call.getString("direction") == "mute" -> 0
            else -> return call.reject("Unknown volume")
        }
        try {
            audio.setStreamVolume(stream, target.coerceIn(0, top), AudioManager.FLAG_SHOW_UI)
        } catch (e: SecurityException) { // Do Not Disturb
            return call.reject("Android didn't allow this", "NOT_ALLOWED", e)
        }
        call.resolve(JSObject().put("percent", Math.round(audio.getStreamVolume(stream) * 100f / top)))
    }

    // ---- People ----

    /** Contacts with a phone number. They stay in the app on this phone. */
    @PluginMethod
    fun listContacts(call: PluginCall) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            return call.reject("Contacts permission is needed", "permission_denied")
        }
        val country = country()
        val contacts = LinkedHashMap<Long, JSObject>()
        val numbers = HashMap<Long, LinkedHashMap<String, String>>()
        val columns = arrayOf(Phone.CONTACT_ID, Phone.DISPLAY_NAME, Phone.NUMBER, Phone.NORMALIZED_NUMBER, Phone.TYPE, Phone.LABEL)
        context.contentResolver.query(Phone.CONTENT_URI, columns, null, null, Phone.DISPLAY_NAME)?.use { rows ->
            while (rows.moveToNext()) {
                val id = rows.getLong(0)
                val name = rows.getString(1) ?: continue
                val number = rows.getString(2) ?: continue
                contacts.getOrPut(id) { JSObject().put("id", id.toString()).put("name", name) }
                // The same number is often stored twice, with and without +91.
                val full = rows.getString(3) ?: PhoneNumberUtils.formatNumberToE164(number, country) ?: number.filter { it.isDigit() || it == '+' }
                val label = Phone.getTypeLabel(context.resources, rows.getInt(4), rows.getString(5)).toString()
                numbers.getOrPut(id) { LinkedHashMap() }.getOrPut(full) { label }
            }
        }
        val list = JSArray()
        contacts.forEach { (id, contact) ->
            val all = JSArray()
            numbers[id].orEmpty().forEach { (number, label) -> all.put(JSObject().put("number", number).put("label", label)) }
            list.put(contact.put("numbers", all))
        }
        call.resolve(JSObject().put("contacts", list))
    }

    private fun country(): String {
        val telephony = context.getSystemService(TelephonyManager::class.java)
        return listOf(telephony.simCountryIso, telephony.networkCountryIso, "in").first { !it.isNullOrBlank() }.uppercase()
    }

    /** Opens WhatsApp on one chat with the text typed in. The user presses
     * Send there: WhatsApp gives other apps no way to send for them. */
    @PluginMethod
    fun openWhatsApp(call: PluginCall) {
        val number = call.getString("number").orEmpty()
        val text = call.getString("text").orEmpty()
        if (!Regex("\\+[1-9]\\d{7,14}").matches(number)) {
            return call.reject("The number needs its country code", "BAD_NUMBER")
        }
        val installed = WHATSAPP.firstOrNull { context.packageManager.getLaunchIntentForPackage(it) != null }
            ?: return call.reject("WhatsApp isn't installed", "NOT_INSTALLED")
        val address = Uri.Builder().scheme("https").authority("wa.me").appendPath(number.drop(1))
            .apply { if (text.isNotEmpty()) appendQueryParameter("text", text) }.build()
        open(call, Intent(Intent.ACTION_VIEW, address).setPackage(installed))
    }

    /** Calls straight away if the user allowed that, otherwise opens the
     * dialler with the number filled in. Only used after a spoken or tapped yes. */
    @PluginMethod
    fun call(call: PluginCall) {
        val number = call.getString("number").orEmpty()
        if (!Regex("\\+?\\d{3,15}").matches(number)) return call.reject("Not a phone number", "BAD_NUMBER")
        val direct = getPermissionState("calls") == PermissionState.GRANTED && !PhoneNumberUtils.isEmergencyNumber(number)
        val action = if (direct) Intent.ACTION_CALL else Intent.ACTION_DIAL
        open(call, Intent(action, Uri.fromParts("tel", number, null)), JSObject().put("calling", direct))
    }

    /** The phone app's own list. Reading it ourselves would need the call-log
     * permission, which Google Play allows only to phone apps. */
    @PluginMethod
    fun openRecentCalls(call: PluginCall) = open(call, Intent(Intent.ACTION_VIEW).setType(CallLog.Calls.CONTENT_TYPE))

    // ---- Clock ----

    @PluginMethod
    fun setAlarm(call: PluginCall) {
        val hour = call.getInt("hour") ?: -1
        val minute = call.getInt("minute") ?: 0
        if (hour !in 0..23 || minute !in 0..59) return call.reject("Not a time")
        val intent = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour)
            .putExtra(AlarmClock.EXTRA_MINUTES, minute)
            .putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("label") ?: "Ram")
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
        try {
            activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: RuntimeException) {
            return call.reject("No clock app can do this", "NOT_INSTALLED", e)
        }
        // Android reports only the next alarm, so this can confirm the new one
        // unless an earlier alarm is already set.
        main.postDelayed({
            val next = context.getSystemService(AlarmManager::class.java).nextAlarmClock?.triggerTime
            val confirmed = next != null && Calendar.getInstance().apply { timeInMillis = next }
                .let { it.get(Calendar.HOUR_OF_DAY) == hour && it.get(Calendar.MINUTE) == minute }
            call.resolve(JSObject().put("confirmed", confirmed))
        }, 1500)
    }

    @PluginMethod
    fun setTimer(call: PluginCall) {
        val seconds = call.getInt("seconds") ?: 0
        if (seconds !in 1..86_400) return call.reject("Not a length of time")
        open(
            call,
            Intent(AlarmClock.ACTION_SET_TIMER)
                .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                .putExtra(AlarmClock.EXTRA_MESSAGE, "Ram")
                .putExtra(AlarmClock.EXTRA_SKIP_UI, true),
        )
    }

    // ---- Everything else ----

    @PluginMethod
    fun openCamera(call: PluginCall) = open(call, Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA))

    @PluginMethod
    fun navigate(call: PluginCall) {
        val place = call.getString("place").orEmpty().trim()
        if (place.isEmpty()) return call.reject("No place")
        val route = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(place)}"))
        val map = Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=${Uri.encode(place)}"))
        open(call, if (route.resolveActivity(context.packageManager) != null) route else map)
    }

    /** Opens a settings page. Ram never changes these switches itself. */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        val own = Uri.fromParts("package", context.packageName, null)
        val intent = when (call.getString("page")) {
            "wifi" -> Intent(Settings.ACTION_WIFI_SETTINGS)
            "bluetooth" -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
            "sound" -> Intent(Settings.ACTION_SOUND_SETTINGS)
            "display" -> Intent(Settings.ACTION_DISPLAY_SETTINGS)
            "battery" -> Intent(Intent.ACTION_POWER_USAGE_SUMMARY)
            "notifications" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, own)
                }
            // For hands-free: opening over other apps, and not being put to sleep.
            "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, own)
            "battery_exemption" -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            "app" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, own)
            else -> return call.reject("Unknown page")
        }
        open(call, intent)
    }

    private companion object {
        val WHATSAPP = listOf("com.whatsapp", "com.whatsapp.w4b")
    }
}
