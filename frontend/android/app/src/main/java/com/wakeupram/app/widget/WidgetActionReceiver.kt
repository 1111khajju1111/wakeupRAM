package com.wakeupram.app.widget

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.wakeupram.app.MainActivity
import java.util.UUID

/** Buttons inside widgets. Not exported, so no other app can trigger it. */
class WidgetActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val uri = intent.data ?: return
        when (uri.host) {
            "refresh" -> {
                WidgetScheduler.refreshNow(context)
                return
            }
            "habit" -> {
                val id = uri.lastPathSegment ?: return
                val day = uri.getQueryParameter("day") ?: return
                // A second tap before the first is sent is dropped here; one
                // that still gets through is a no-op on the server.
                if (!WidgetCache.enqueue(context, PendingAction.habit(id, day))) return
            }
            "water" -> {
                val amount = uri.getQueryParameter("ml")?.toIntOrNull() ?: return
                val day = uri.getQueryParameter("day") ?: return
                val requestId = UUID.randomUUID().toString()
                if (!WidgetCache.enqueue(context, PendingAction.water(requestId, day, amount))) return
            }
            else -> return
        }
        WidgetRenderer.renderAll(context)
        WidgetScheduler.sendPendingActions(context)
    }

    companion object {
        const val WATER_STEP_ML = 250

        fun refresh(context: Context): PendingIntent = broadcast(context, "refresh")

        fun completeHabit(context: Context, habitId: String, day: String): PendingIntent =
            broadcast(context, "habit/$habitId?day=$day")

        fun addWater(context: Context, day: String): PendingIntent =
            broadcast(context, "water?ml=$WATER_STEP_ML&day=$day")

        // The URI is part of PendingIntent identity, so each habit gets its own.
        private fun broadcast(context: Context, target: String): PendingIntent = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, WidgetActionReceiver::class.java).setData(Uri.parse("wakeupram-widget://$target")),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        /** Opens the app on a route; src/app/NativeNavigation.tsx checks it
         * against an allow-list. */
        fun openApp(context: Context, route: String): PendingIntent = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse("wakeupram://open$route"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
