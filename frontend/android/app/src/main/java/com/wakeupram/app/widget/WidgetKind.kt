package com.wakeupram.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.os.Bundle

enum class WidgetKind(val id: String, val provider: Class<out AppWidgetProvider>) {
    MISSION("mission", DailyMissionWidgetProvider::class.java),
    COUNTDOWN("countdown", CountdownWidgetProvider::class.java),
    HABITS("habits", HabitWidgetProvider::class.java),
    HEALTH("health", HealthWidgetProvider::class.java),
    INSIGHT("insight", InsightWidgetProvider::class.java);

    fun placedIds(context: Context): IntArray =
        AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, provider))

    companion object {
        fun anyPlaced(context: Context): Boolean = values().any { it.placedIds(context).isNotEmpty() }
    }
}

/**
 * Shared behaviour of the five providers. Callbacks run on the main thread,
 * so they only draw from the cache and hand network work to WorkManager.
 * Android also calls onUpdate after a reboot and after an app update, which
 * is what brings widgets back in both cases.
 */
abstract class WakeUpRamWidgetProvider(private val kind: () -> WidgetKind) : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        WidgetRenderer.render(context, kind(), appWidgetIds)
        WidgetScheduler.ensurePeriodicRefresh(context)
        WidgetScheduler.refreshNow(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        WidgetRenderer.render(context, kind(), intArrayOf(appWidgetId))
    }

    override fun onDisabled(context: Context) {
        if (!WidgetKind.anyPlaced(context)) WidgetScheduler.stop(context)
    }
}

class DailyMissionWidgetProvider : WakeUpRamWidgetProvider({ WidgetKind.MISSION })

class HabitWidgetProvider : WakeUpRamWidgetProvider({ WidgetKind.HABITS })

class HealthWidgetProvider : WakeUpRamWidgetProvider({ WidgetKind.HEALTH })

class InsightWidgetProvider : WakeUpRamWidgetProvider({ WidgetKind.INSIGHT })

class CountdownWidgetProvider : WakeUpRamWidgetProvider({ WidgetKind.COUNTDOWN }) {
    /** Android reuses widget ids; a leftover choice would show the wrong countdown. */
    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        appWidgetIds.forEach { CountdownWidgetPrefs.clear(context, it) }
    }
}
