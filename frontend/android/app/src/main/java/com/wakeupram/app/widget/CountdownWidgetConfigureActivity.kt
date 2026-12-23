package com.wakeupram.app.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.ListView
import android.widget.TextView
import com.wakeupram.app.R
import java.util.concurrent.Executors

/**
 * Lets the user pin one countdown to a Countdown widget. Optional: from
 * Android 12 the widget can be added without it and follows the soonest
 * active countdown; long-press the widget to reopen this screen.
 */
class CountdownWidgetConfigureActivity : Activity() {
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private val executor = Executors.newSingleThreadExecutor()
    private val mainThread = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Backing out must not leave a half-configured widget behind.
        setResult(RESULT_CANCELED)
        appWidgetId = intent?.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID,
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // The activity is exported (launchers start it), so make sure the id
        // really is one of our Countdown widgets.
        if (appWidgetId !in WidgetKind.COUNTDOWN.placedIds(this) && !isBeingAdded()) {
            finish()
            return
        }
        setContentView(R.layout.activity_countdown_widget_configure)
        findViewById<Button>(R.id.configure_soonest).setOnClickListener { finishWith(null) }
        load()
    }

    private fun isBeingAdded(): Boolean =
        AppWidgetManager.getInstance(this).getAppWidgetInfo(appWidgetId)?.provider?.className ==
            CountdownWidgetProvider::class.java.name

    private fun load() {
        val session = WidgetSession.read(this)
        if (session == null) {
            showStatus(R.string.widget_signed_out)
            return
        }
        WidgetCache.read(this)?.summary?.let { show(it.countdowns) } ?: showStatus(R.string.widget_loading)
        val app = applicationContext
        executor.execute {
            WidgetUpdateWorker.apply(app, session, WidgetApiClient(session).summary())
            val snapshot = WidgetCache.read(app)
            mainThread.post {
                if (isFinishing || isDestroyed) return@post
                val summary = snapshot?.summary
                when {
                    summary != null -> show(summary.countdowns)
                    snapshot?.problem == WidgetCache.Problem.EXPIRED -> showStatus(R.string.widget_session_expired)
                    snapshot?.problem == WidgetCache.Problem.OFFLINE -> showStatus(R.string.widget_offline)
                    else -> showStatus(R.string.widget_error)
                }
            }
        }
    }

    private fun showStatus(message: Int) {
        findViewById<TextView>(R.id.configure_status).apply {
            visibility = View.VISIBLE
            setText(message)
        }
    }

    private fun show(all: List<WidgetSummary.Countdown>) {
        val countdowns = all.filter { it.targetMillis > System.currentTimeMillis() }
        if (countdowns.isEmpty()) {
            showStatus(R.string.widget_countdown_none)
            return
        }
        findViewById<TextView>(R.id.configure_status).visibility = View.GONE
        findViewById<ListView>(R.id.configure_list).apply {
            adapter = ArrayAdapter(context, android.R.layout.simple_list_item_1, countdowns.map { it.title })
            setOnItemClickListener { _, _, position, _ ->
                finishWith(countdowns[position].let { CountdownWidgetPrefs.Choice(it.id, it.title) })
            }
        }
    }

    private fun finishWith(choice: CountdownWidgetPrefs.Choice?) {
        CountdownWidgetPrefs.save(this, appWidgetId, choice)
        WidgetRenderer.render(this, WidgetKind.COUNTDOWN, intArrayOf(appWidgetId))
        WidgetScheduler.ensurePeriodicRefresh(this)
        WidgetScheduler.refreshNow(this)
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId))
        finish()
    }

    override fun onDestroy() {
        executor.shutdown()
        super.onDestroy()
    }
}
