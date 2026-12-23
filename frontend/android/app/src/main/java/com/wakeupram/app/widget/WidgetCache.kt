package com.wakeupram.app.widget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONException

/**
 * Last good answer from the server, so every widget can draw instantly and
 * offline. Private to the app, excluded from backup, wiped on sign-out and
 * whenever the signed-in account changes.
 */
object WidgetCache {
    enum class Problem { NONE, OFFLINE, SERVER, EXPIRED }

    class Snapshot(
        val summary: WidgetSummary?,
        val fetchedAt: Long,
        val problem: Problem,
        val pending: List<PendingAction>,
    )

    private const val FILE = "wake_up_ram_widget_cache"
    private const val TOKEN = "token"
    private const val BODY = "body"
    private const val FETCHED_AT = "fetched_at"
    private const val PROBLEM = "problem"
    private const val PENDING = "pending"

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** Null when signed out. Anything cached for a different session is
     * erased here rather than merely hidden. */
    @Synchronized
    fun read(context: Context): Snapshot? {
        val session = WidgetSession.read(context)
        val prefs = prefs(context)
        if (session == null) {
            clear(context)
            return null
        }
        if (prefs.getString(TOKEN, null) != session.token) {
            prefs.edit().clear().putString(TOKEN, session.token).commit()
        }
        val summary = try {
            prefs.getString(BODY, null)?.let(WidgetSummary::parse)?.takeIf { it.userId == session.userId }
        } catch (e: JSONException) {
            null // written by a different app version
        }
        return Snapshot(
            summary = summary,
            fetchedAt = prefs.getLong(FETCHED_AT, 0),
            problem = Problem.values().firstOrNull { it.name == prefs.getString(PROBLEM, null) } ?: Problem.NONE,
            pending = PendingAction.parseList(prefs.getString(PENDING, null)),
        )
    }

    /** Ignored if the user signed out or switched account while the request
     * was in flight. */
    @Synchronized
    fun store(context: Context, session: WidgetSession, body: String) {
        if (WidgetSession.read(context)?.token != session.token) return
        prefs(context).edit()
            .putString(TOKEN, session.token)
            .putString(BODY, body)
            .putLong(FETCHED_AT, System.currentTimeMillis())
            .putString(PROBLEM, Problem.NONE.name)
            .commit()
    }

    @Synchronized
    fun setProblem(context: Context, session: WidgetSession, problem: Problem) {
        if (WidgetSession.read(context)?.token != session.token) return
        val editor = prefs(context).edit().putString(PROBLEM, problem.name)
        // The server no longer accepts this session, so stop showing its data.
        if (problem == Problem.EXPIRED) editor.remove(BODY).remove(PENDING)
        editor.commit()
    }

    /** False if the same tap is already queued. */
    @Synchronized
    fun enqueue(context: Context, action: PendingAction): Boolean {
        val pending = read(context)?.pending ?: return false
        if (pending.any { it.kind == action.kind && it.id == action.id && it.day == action.day }) return false
        prefs(context).edit().putString(PENDING, PendingAction.toJsonArray(pending + action)).commit()
        return true
    }

    @Synchronized
    fun dequeue(context: Context, action: PendingAction) {
        val remaining = (read(context)?.pending ?: return) - action
        prefs(context).edit().putString(PENDING, PendingAction.toJsonArray(remaining)).commit()
    }

    @Synchronized
    fun clear(context: Context) {
        prefs(context).edit().clear().commit()
    }
}
