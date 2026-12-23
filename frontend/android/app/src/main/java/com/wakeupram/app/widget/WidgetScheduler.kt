package com.wakeupram.app.widget

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

/**
 * All background work for the widgets. One request refreshes all of them:
 *  - every 30 minutes while any widget is placed (WorkManager's floor is 15);
 *    Android may stretch this in Doze or battery saver;
 *  - shortly after something changes in the app, several changes in a row
 *    collapsing into one request;
 *  - a redraw from cache, no network, at midnight and when a countdown ends.
 * WorkManager keeps its queue across reboots.
 */
object WidgetScheduler {
    private const val PERIODIC = "widget_periodic_refresh"
    private const val NOW = "widget_refresh_now"
    private const val ACTIONS = "widget_actions"
    private const val REDRAW = "widget_redraw"
    private const val PERIOD_MINUTES = 30L

    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun ensurePeriodicRefresh(context: Context) {
        // No network constraint: offline runs still redraw, so the widgets
        // say "offline" instead of silently going stale.
        val work = PeriodicWorkRequest.Builder(
            WidgetUpdateWorker::class.java, PERIOD_MINUTES, TimeUnit.MINUTES,
        ).build()
        WorkManager.getInstance(context)
            .enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, work)
    }

    fun refreshNow(context: Context, delaySeconds: Long = 0) {
        if (!WidgetKind.anyPlaced(context)) return
        val work = OneTimeWorkRequest.Builder(WidgetUpdateWorker::class.java)
            .setInitialDelay(delaySeconds, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, work)
    }

    fun sendPendingActions(context: Context) {
        val work = OneTimeWorkRequest.Builder(WidgetActionWorker::class.java)
            .setConstraints(online)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context)
            .enqueueUniqueWork(ACTIONS, ExistingWorkPolicy.APPEND_OR_REPLACE, work)
    }

    fun redrawAt(context: Context, atMillis: Long) {
        val delay = (atMillis - System.currentTimeMillis()).coerceAtLeast(1_000)
        val work = OneTimeWorkRequest.Builder(WidgetRedrawWorker::class.java)
            .setInitialDelay(delay, TimeUnit.MILLISECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(REDRAW, ExistingWorkPolicy.REPLACE, work)
    }

    fun stop(context: Context) {
        val manager = WorkManager.getInstance(context)
        listOf(PERIODIC, NOW, REDRAW).forEach(manager::cancelUniqueWork)
    }

    fun cancelPendingActions(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(ACTIONS)
    }
}
