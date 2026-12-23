package com.wakeupram.app.widget

import android.content.Context
import org.json.JSONObject

/**
 * The limited credential the widgets use. It is written by the web layer
 * (src/services/widgetSession.ts) through @capacitor/preferences and opens
 * only /api/v1/widgets/ on the backend. The main sign-in tokens are never
 * read here: they rotate on every refresh, and a second reader racing the app
 * would look like token theft to the server and sign the user out.
 */
data class WidgetSession(val token: String, val userId: String, val apiBaseUrl: String) {
    companion object {
        // Checked against the plugin's source, PreferencesConfiguration.java
        // (@capacitor/preferences 8.0.1): DEFAULTS.group = "CapacitorStorage",
        // opened by name with MODE_PRIVATE, keys stored without a prefix.
        // scripts/check-android-contracts.mjs fails CI if an upgrade changes it.
        const val PREFERENCES_FILE = "CapacitorStorage"
        const val KEY = "wake_up_ram.widget_session"

        fun read(context: Context): WidgetSession? =
            parse(context.getSharedPreferences(PREFERENCES_FILE, Context.MODE_PRIVATE).getString(KEY, null))

        fun parse(raw: String?): WidgetSession? {
            if (raw.isNullOrEmpty()) return null
            return try {
                val json = JSONObject(raw)
                WidgetSession(
                    token = json.getString("token"),
                    userId = json.getString("userId"),
                    apiBaseUrl = json.getString("apiBaseUrl").trimEnd('/'),
                ).takeIf { it.token.isNotEmpty() && it.apiBaseUrl.startsWith("http") }
            } catch (e: org.json.JSONException) {
                null
            }
        }
    }
}
