package com.wakeupram.app.voice

import android.Manifest
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import com.wakeupram.app.MainActivity
import com.wakeupram.app.R

/**
 * Hands-free listening. A foreground service of type "microphone", so its
 * notification is always visible and always has a Stop button.
 *
 * Android only lets it start while the app is on screen. If Android stops it,
 * or the phone restarts, it can't start itself again: a notification asks the
 * user to tap.
 */
class ListeningService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            VoicePrefs(this).handsFree = false
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(LISTENING_ID, listeningNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(LISTENING_ID, listeningNotification())
            }
        } catch (_: RuntimeException) { // started too late, or the permission was taken away
            stopSelf()
            return START_NOT_STICKY
        }
        running = true
        VoiceEngine.onWakeFailed = { stopSelf() }
        VoiceEngine.startWake(this, VoicePrefs(this).sensitivity)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        VoiceEngine.onWakeFailed = null
        VoiceEngine.stopWake()
        if (VoicePrefs(this).handsFree) showResume(this)
    }

    private fun listeningNotification(): Notification {
        val stop = PendingIntent.getService(
            this, 1, Intent(this, ListeningService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        return builder(this, CHANNEL_LISTENING, NotificationManager.IMPORTANCE_LOW, R.string.voice_channel_listening)
            .setContentTitle(getString(R.string.voice_listening_title))
            .setContentText(getString(R.string.voice_listening_text))
            .setContentIntent(open(this, "/assistant"))
            .addAction(Notification.Action.Builder(null, getString(R.string.voice_stop), stop).build())
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val ACTION_STOP = "com.wakeupram.app.STOP_LISTENING"
        private const val CHANNEL_LISTENING = "voice_listening"
        private const val CHANNEL_WAKE = "voice_wake"
        private const val LISTENING_ID = 7001
        private const val WAKE_ID = 7002
        private const val RESUME_ID = 7003

        @Volatile var running = false
            private set

        fun start(context: Context) {
            context.getSystemService(NotificationManager::class.java).cancel(RESUME_ID)
            val intent = Intent(context, ListeningService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, ListeningService::class.java))
            context.getSystemService(NotificationManager::class.java).cancel(RESUME_ID)
        }

        fun canOpenOverApps(context: Context) =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(context)

        /** "Hey Ram" was heard while another app was in front. Opens Ram if the
         * user allowed that and the phone is unlocked; otherwise asks for a tap. */
        fun bringToFront(context: Context) {
            val locked = context.getSystemService(KeyguardManager::class.java).isKeyguardLocked
            if (!locked && canOpenOverApps(context)) {
                context.startActivity(openIntent(context, "/assistant?wake=1").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            }
            notify(
                context, WAKE_ID,
                builder(context, CHANNEL_WAKE, NotificationManager.IMPORTANCE_HIGH, R.string.voice_channel_wake)
                    .setContentTitle(context.getString(R.string.voice_wake_title))
                    .setContentText(context.getString(if (locked) R.string.voice_wake_locked else R.string.voice_wake_text))
                    .setContentIntent(open(context, "/assistant?wake=1"))
                    .setAutoCancel(true)
                    .build(),
            )
        }

        fun showResume(context: Context) = notify(
            context, RESUME_ID,
            builder(context, CHANNEL_LISTENING, NotificationManager.IMPORTANCE_LOW, R.string.voice_channel_listening)
                .setContentTitle(context.getString(R.string.voice_resume_title))
                .setContentText(context.getString(R.string.voice_resume_text))
                .setContentIntent(open(context, "/assistant?resume=1"))
                .setAutoCancel(true)
                .build(),
        )

        private fun openIntent(context: Context, route: String) =
            Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW).setData(Uri.parse("wakeupram://open$route"))

        private fun open(context: Context, route: String): PendingIntent = PendingIntent.getActivity(
            context, route.hashCode(), openIntent(context, route), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        @Suppress("DEPRECATION") // the builder without a channel, for Android 7
        private fun builder(context: Context, channel: String, importance: Int, name: Int): Notification.Builder {
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.getSystemService(NotificationManager::class.java)
                    .createNotificationChannel(NotificationChannel(channel, context.getString(name), importance))
                Notification.Builder(context, channel)
            } else {
                Notification.Builder(context)
            }
            return builder.setSmallIcon(R.drawable.ic_stat_wake_up_ram)
        }

        private fun notify(context: Context, id: Int, notification: Notification) {
            val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            if (allowed) context.getSystemService(NotificationManager::class.java).notify(id, notification)
        }
    }
}

/** After a restart or an app update Android doesn't allow the microphone to
 * start by itself, so this only offers it. */
class ListeningRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val expected = intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        if (expected && VoicePrefs(context).handsFree) ListeningService.showResume(context)
    }
}
