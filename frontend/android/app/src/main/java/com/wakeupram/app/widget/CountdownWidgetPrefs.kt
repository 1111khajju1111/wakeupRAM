package com.wakeupram.app.widget

import android.content.Context

/** Which countdown each placed Countdown widget follows. No entry means "the
 * soonest active one", so several widgets can show different countdowns. */
object CountdownWidgetPrefs {
    data class Choice(val countdownId: String, val title: String)

    private const val FILE = "wake_up_ram_countdown_widgets"

    private fun prefs(context: Context) = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun choice(context: Context, appWidgetId: Int): Choice? {
        val prefs = prefs(context)
        val id = prefs.getString("id_$appWidgetId", null) ?: return null
        return Choice(id, prefs.getString("title_$appWidgetId", "").orEmpty())
    }

    fun save(context: Context, appWidgetId: Int, choice: Choice?) {
        if (choice == null) {
            clear(context, appWidgetId)
            return
        }
        prefs(context).edit()
            .putString("id_$appWidgetId", choice.countdownId)
            .putString("title_$appWidgetId", choice.title)
            .apply()
    }

    fun clear(context: Context, appWidgetId: Int) {
        prefs(context).edit().remove("id_$appWidgetId").remove("title_$appWidgetId").apply()
    }

    /** Titles belong to the account that chose them. */
    fun clearAll(context: Context) {
        prefs(context).edit().clear().commit()
    }
}
