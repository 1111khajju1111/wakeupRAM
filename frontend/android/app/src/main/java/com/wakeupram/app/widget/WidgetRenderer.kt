package com.wakeupram.app.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.res.Configuration
import android.os.SystemClock
import android.text.format.DateUtils
import android.view.View
import android.widget.RemoteViews
import com.wakeupram.app.R
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Turns the cached state into RemoteViews. Never touches the network, so it
 * is safe on the main thread. Colours come from day/night resources inside
 * the layouts, resolved by the launcher, so a theme switch needs no redraw.
 */
object WidgetRenderer {
    private const val MAX_HABIT_ROWS = 5
    private const val HABIT_CHROME_DP = 64
    private const val HABIT_ROW_DP = 40

    private val HABIT_ROWS = intArrayOf(
        R.id.habit_row_1, R.id.habit_row_2, R.id.habit_row_3, R.id.habit_row_4, R.id.habit_row_5,
    )
    private val HABIT_CHECKS = intArrayOf(
        R.id.habit_check_1, R.id.habit_check_2, R.id.habit_check_3, R.id.habit_check_4, R.id.habit_check_5,
    )
    private val HABIT_TITLES = intArrayOf(
        R.id.habit_title_1, R.id.habit_title_2, R.id.habit_title_3, R.id.habit_title_4, R.id.habit_title_5,
    )
    private val HABIT_STREAKS = intArrayOf(
        R.id.habit_streak_1, R.id.habit_streak_2, R.id.habit_streak_3, R.id.habit_streak_4, R.id.habit_streak_5,
    )

    fun renderAll(context: Context) = WidgetKind.values().forEach { render(context, it, it.placedIds(context)) }

    fun render(context: Context, kind: WidgetKind, appWidgetIds: IntArray) {
        if (appWidgetIds.isEmpty()) return
        val manager = AppWidgetManager.getInstance(context)
        val snapshot = WidgetCache.read(context)
        val text = localized(context, snapshot?.summary?.language)
        appWidgetIds.forEach { id ->
            manager.updateAppWidget(id, build(context, text, manager, kind, id, snapshot))
        }
        scheduleNextRedraw(context, snapshot)
    }

    /** Text follows the language chosen in the app, not the phone's. */
    private fun localized(context: Context, language: String?): Context {
        if (language.isNullOrEmpty()) return context
        val configuration = Configuration(context.resources.configuration)
        configuration.setLocale(Locale(language))
        return context.createConfigurationContext(configuration)
    }

    internal fun build(
        context: Context,
        text: Context,
        manager: AppWidgetManager,
        kind: WidgetKind,
        appWidgetId: Int,
        snapshot: WidgetCache.Snapshot?,
    ): RemoteViews {
        if (snapshot == null) {
            return message(context, text, kind, R.string.widget_signed_out, R.string.widget_tap_sign_in, "/")
        }
        if (snapshot.problem == WidgetCache.Problem.EXPIRED) {
            return message(context, text, kind, R.string.widget_session_expired, R.string.widget_tap_sign_in, "/")
        }
        val summary = snapshot.summary?.withPending(snapshot.pending)
            ?: return when (snapshot.problem) {
                WidgetCache.Problem.OFFLINE ->
                    message(context, text, kind, R.string.widget_offline, R.string.widget_offline_hint, "/")
                WidgetCache.Problem.SERVER ->
                    message(context, text, kind, R.string.widget_error, R.string.widget_error_hint, "/")
                else -> message(context, text, kind, R.string.widget_loading, null, "/")
            }

        // Yesterday's tasks shown as today's would be wrong, not just old.
        // Countdowns and the insight don't depend on the day.
        val isDaily = kind == WidgetKind.MISSION || kind == WidgetKind.HABITS || kind == WidgetKind.HEALTH
        if (isDaily && summary.localDate != CountdownTimeFormatter.localDate(System.currentTimeMillis())) {
            val hint = if (snapshot.problem == WidgetCache.Problem.OFFLINE) R.string.widget_offline_hint else null
            return message(context, text, kind, R.string.widget_new_day, hint, "/")
        }

        val views = when (kind) {
            WidgetKind.MISSION -> mission(context, text, summary.mission)
            WidgetKind.COUNTDOWN -> countdown(context, text, appWidgetId, summary.countdowns)
            WidgetKind.HABITS -> habits(context, text, manager, appWidgetId, summary)
            WidgetKind.HEALTH -> health(context, text, summary)
            WidgetKind.INSIGHT -> insight(context, text, summary)
        }
        views.setOnClickPendingIntent(R.id.widget_refresh, WidgetActionReceiver.refresh(context))
        views.setContentDescription(R.id.widget_refresh, text.getString(R.string.widget_refresh))
        showFreshness(text, views, snapshot)
        return views
    }

    /** Loading, signed out, expired, offline, error and empty all share this. */
    private fun message(
        context: Context,
        text: Context,
        kind: WidgetKind,
        title: Int,
        hint: Int?,
        route: String,
    ): RemoteViews = message(context, text, kind, text.getString(title), hint?.let(text::getString), route)

    private fun message(
        context: Context,
        text: Context,
        kind: WidgetKind,
        title: String,
        hint: String?,
        route: String,
    ) = RemoteViews(context.packageName, R.layout.widget_message).apply {
        setTextViewText(R.id.widget_label, text.getString(labelOf(kind)))
        setTextViewText(R.id.widget_message_title, title)
        setTextOrHide(R.id.widget_message_hint, hint)
        setOnClickPendingIntent(android.R.id.background, WidgetActionReceiver.openApp(context, route))
        setOnClickPendingIntent(R.id.widget_refresh, WidgetActionReceiver.refresh(context))
        setContentDescription(R.id.widget_refresh, text.getString(R.string.widget_refresh))
        setViewVisibility(R.id.widget_status, View.GONE)
    }

    private fun labelOf(kind: WidgetKind) = when (kind) {
        WidgetKind.MISSION -> R.string.widget_mission_label
        WidgetKind.COUNTDOWN -> R.string.widget_countdown_label
        WidgetKind.HABITS -> R.string.widget_habits_label
        WidgetKind.HEALTH -> R.string.widget_health_label
        WidgetKind.INSIGHT -> R.string.widget_insight_label
    }

    private fun showFreshness(text: Context, views: RemoteViews, snapshot: WidgetCache.Snapshot) {
        val note = when {
            snapshot.problem == WidgetCache.Problem.OFFLINE || snapshot.problem == WidgetCache.Problem.SERVER -> {
                val time = DateUtils.formatDateTime(
                    text, snapshot.fetchedAt, DateUtils.FORMAT_SHOW_TIME or
                        if (DateUtils.isToday(snapshot.fetchedAt)) 0 else DateUtils.FORMAT_SHOW_DATE,
                )
                text.getString(R.string.widget_not_updated_since, time)
            }
            snapshot.pending.isNotEmpty() -> text.getString(R.string.widget_saving)
            else -> null
        }
        views.setTextOrHide(R.id.widget_status, note)
    }

    private fun mission(context: Context, text: Context, mission: WidgetSummary.Mission) =
        RemoteViews(context.packageName, R.layout.widget_mission).apply {
            val today = DateUtils.formatDateTime(
                text, System.currentTimeMillis(), DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE or
                    DateUtils.FORMAT_ABBREV_ALL or DateUtils.FORMAT_NO_YEAR,
            )
            setTextViewText(R.id.widget_label, today)
            setTextViewText(
                R.id.mission_title,
                when {
                    mission.title == null -> text.getString(R.string.widget_mission_none)
                    mission.completed -> "✓ ${mission.title}"
                    else -> mission.title
                },
            )
            setProgressBar(R.id.mission_progress, 100, mission.progressPercent, false)
            setTextViewText(
                R.id.mission_tasks,
                if (mission.totalTasks == 0) {
                    text.getString(R.string.widget_mission_no_tasks)
                } else {
                    text.getString(R.string.widget_mission_tasks, mission.completedTasks, mission.totalTasks)
                },
            )
            setTextOrHide(R.id.mission_streak, streak(text, mission.streakDays))
            setOnClickPendingIntent(android.R.id.background, WidgetActionReceiver.openApp(context, "/today"))
        }

    private fun countdown(
        context: Context,
        text: Context,
        appWidgetId: Int,
        countdowns: List<WidgetSummary.Countdown>,
    ): RemoteViews {
        val now = System.currentTimeMillis()
        val choice = CountdownWidgetPrefs.choice(context, appWidgetId)
        val active = countdowns.filter { it.targetMillis > now }
        val shown = if (choice == null) active.firstOrNull() else active.firstOrNull { it.id == choice.countdownId }
        val left = shown?.let { CountdownTimeFormatter.remaining(it.targetMillis, now) }
        if (shown == null || left == null) {
            return if (choice == null) {
                message(
                    context, text, WidgetKind.COUNTDOWN,
                    R.string.widget_countdown_none, R.string.widget_countdown_create, "/countdowns",
                )
            } else {
                // Passed, paused and deleted all leave the active list.
                message(
                    context, text, WidgetKind.COUNTDOWN,
                    text.getString(R.string.widget_countdown_ended, choice.title),
                    text.getString(R.string.widget_countdown_manage), "/countdowns",
                )
            }
        }

        return RemoteViews(context.packageName, R.layout.widget_countdown).apply {
            setTextViewText(R.id.widget_label, text.getString(R.string.widget_countdown_label))
            setTextViewText(R.id.countdown_title, shown.title)
            if (left.days > 0) {
                setViewVisibility(R.id.countdown_clock, View.GONE)
                setViewVisibility(R.id.countdown_number, View.VISIBLE)
                setViewVisibility(R.id.countdown_unit, View.VISIBLE)
                setTextViewText(R.id.countdown_number, NumberFormat.getIntegerInstance().format(left.days))
                val days = text.resources.getQuantityString(R.plurals.widget_days, left.days.toInt())
                setTextViewText(
                    R.id.countdown_unit,
                    if (left.days < 7) text.getString(R.string.widget_days_hours, days, left.hours) else days,
                )
            } else {
                // Final day: the system ticks this every second by itself, at
                // no battery or network cost to us.
                setViewVisibility(R.id.countdown_number, View.GONE)
                setViewVisibility(R.id.countdown_unit, View.GONE)
                setViewVisibility(R.id.countdown_clock, View.VISIBLE)
                val base = SystemClock.elapsedRealtime() + (shown.targetMillis - now)
                setChronometerCountDown(R.id.countdown_clock, true)
                setChronometer(R.id.countdown_clock, base, null, true)
            }
            setTextViewText(
                R.id.countdown_date,
                DateFormat.getDateTimeInstance(
                    DateFormat.MEDIUM, DateFormat.SHORT, text.resources.configuration.locales[0],
                ).format(Date(shown.targetMillis)),
            )
            setTextOrHide(
                R.id.countdown_priority,
                when (shown.priority) {
                    "high" -> text.getString(R.string.widget_priority_high)
                    "low" -> text.getString(R.string.widget_priority_low)
                    else -> null
                },
            )
            setOnClickPendingIntent(
                android.R.id.background, WidgetActionReceiver.openApp(context, "/countdowns?focus=${shown.id}"),
            )
        }
    }

    private fun habits(
        context: Context,
        text: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        summary: WidgetSummary,
    ): RemoteViews {
        val habits = summary.habits
        if (habits.items.isEmpty()) {
            return message(
                context, text, WidgetKind.HABITS,
                R.string.widget_habits_none, R.string.widget_habits_create, "/habits",
            )
        }
        val heightDp = manager.getAppWidgetOptions(appWidgetId)
            .getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110)
        val rows = habitRows(heightDp).coerceAtMost(habits.items.size)

        return RemoteViews(context.packageName, R.layout.widget_habits).apply {
            setTextViewText(R.id.widget_label, text.getString(R.string.widget_habits_label))
            setTextViewText(
                R.id.habits_summary,
                text.getString(R.string.widget_habits_summary, habits.completed, habits.total, habits.percent),
            )
            setProgressBar(R.id.habits_progress, 100, habits.percent, false)
            for (index in 0 until MAX_HABIT_ROWS) {
                if (index >= rows) {
                    setViewVisibility(HABIT_ROWS[index], View.GONE)
                    continue
                }
                val habit = habits.items[index]
                setViewVisibility(HABIT_ROWS[index], View.VISIBLE)
                setTextViewText(HABIT_TITLES[index], habit.title)
                setTextViewText(HABIT_STREAKS[index], if (habit.streakDays > 0) habit.streakDays.toString() else "")
                setContentDescription(HABIT_STREAKS[index], streak(text, habit.streakDays))
                setImageViewResource(
                    HABIT_CHECKS[index],
                    if (habit.completed) R.drawable.widget_check_on else R.drawable.widget_check_off,
                )
                setContentDescription(
                    HABIT_CHECKS[index],
                    text.getString(
                        if (habit.completed) R.string.widget_habit_done else R.string.widget_habit_mark_done, habit.title,
                    ),
                )
                // A finished habit's tick opens the app instead of doing nothing.
                setOnClickPendingIntent(
                    HABIT_CHECKS[index],
                    if (habit.completed) {
                        WidgetActionReceiver.openApp(context, "/habits")
                    } else {
                        WidgetActionReceiver.completeHabit(context, habit.id, summary.localDate)
                    },
                )
            }
            val hidden = habits.items.size - rows
            setTextOrHide(R.id.habits_more, if (hidden > 0) text.getString(R.string.widget_habits_more, hidden) else null)
            setOnClickPendingIntent(android.R.id.background, WidgetActionReceiver.openApp(context, "/habits"))
        }
    }

    fun habitRows(heightDp: Int): Int = ((heightDp - HABIT_CHROME_DP) / HABIT_ROW_DP).coerceIn(1, MAX_HABIT_ROWS)

    private fun health(context: Context, text: Context, summary: WidgetSummary): RemoteViews {
        val health = summary.health
        if (health.enabled.isEmpty()) {
            return message(
                context, text, WidgetKind.HEALTH,
                R.string.widget_health_all_off, R.string.widget_open_settings, "/settings",
            )
        }
        val nothing = text.getString(R.string.widget_not_recorded)
        return RemoteViews(context.packageName, R.layout.widget_health).apply {
            setTextViewText(R.id.widget_label, text.getString(R.string.widget_health_label))

            val water = "water" in health.enabled
            setViewVisibility(R.id.health_water_row, if (water) View.VISIBLE else View.GONE)
            setTextViewText(R.id.health_water_label, text.getString(R.string.widget_water))
            val number = NumberFormat.getIntegerInstance()
            setTextViewText(
                R.id.health_water_value,
                when {
                    health.waterGoalMl != null -> text.getString(
                        R.string.widget_ml_of, number.format(health.waterMl ?: 0), number.format(health.waterGoalMl),
                    )
                    health.waterMl != null -> text.getString(R.string.widget_ml, number.format(health.waterMl))
                    else -> nothing
                },
            )
            val showBar = water && health.waterGoalMl != null
            setViewVisibility(R.id.health_water_progress, if (showBar) View.VISIBLE else View.GONE)
            if (showBar) {
                val goal = health.waterGoalMl ?: 1
                setProgressBar(R.id.health_water_progress, goal, (health.waterMl ?: 0).coerceAtMost(goal), false)
            }
            setTextViewText(R.id.health_add_water, text.getString(R.string.widget_add_water, WidgetActionReceiver.WATER_STEP_ML))
            setOnClickPendingIntent(R.id.health_add_water, WidgetActionReceiver.addWater(context, summary.localDate))

            setViewVisibility(R.id.health_workout_row, if ("workout" in health.enabled) View.VISIBLE else View.GONE)
            setTextViewText(R.id.health_workout_label, text.getString(R.string.widget_workout))
            setTextViewText(
                R.id.health_workout_value, minutes(text, health.workoutMinutes, health.workoutGoalMinutes) ?: nothing,
            )
            setViewVisibility(R.id.health_sleep_row, if ("sleep" in health.enabled) View.VISIBLE else View.GONE)
            setTextViewText(R.id.health_sleep_label, text.getString(R.string.widget_sleep))
            setTextViewText(
                R.id.health_sleep_value, minutes(text, health.sleepMinutes, health.sleepGoalMinutes) ?: nothing,
            )
            setTextOrHide(
                R.id.health_goals,
                if (health.goalsSet > 0) {
                    text.getString(R.string.widget_goals_met, health.goalsMet, health.goalsSet)
                } else {
                    null
                },
            )
            setOnClickPendingIntent(android.R.id.background, WidgetActionReceiver.openApp(context, "/health"))
        }
    }

    /** Null when nothing was recorded: a goal alone must not read as "0 min done". */
    private fun minutes(text: Context, value: Int?, goal: Int?): String? {
        if (value == null) return null
        val done = duration(text, value)
        return if (goal == null) done else text.getString(R.string.widget_of, done, duration(text, goal))
    }

    private fun duration(text: Context, minutes: Int): String = when {
        minutes < 60 -> text.getString(R.string.widget_minutes, minutes)
        minutes % 60 == 0 -> text.getString(R.string.widget_hours, minutes / 60)
        else -> text.getString(R.string.widget_hours_minutes, minutes / 60, minutes % 60)
    }

    private fun insight(context: Context, text: Context, summary: WidgetSummary): RemoteViews {
        val insight = summary.insight ?: return if (summary.insightEnabled) {
            message(
                context, text, WidgetKind.INSIGHT,
                R.string.widget_insight_none, R.string.widget_insight_none_hint, "/insights",
            )
        } else {
            message(
                context, text, WidgetKind.INSIGHT,
                R.string.widget_insight_off, R.string.widget_open_settings, "/settings",
            )
        }
        return RemoteViews(context.packageName, R.layout.widget_insight).apply {
            setTextViewText(R.id.widget_label, text.getString(R.string.widget_insight_label))
            setTextViewText(
                R.id.insight_basis,
                if (insight.basis == "known" || insight.confidencePercent == null) {
                    text.getString(R.string.widget_insight_known)
                } else {
                    text.getString(R.string.widget_insight_pattern, insight.confidencePercent)
                },
            )
            setTextViewText(R.id.insight_observation, insight.observation)
            setTextViewText(R.id.insight_suggestion, "→ ${insight.suggestion}")
            setOnClickPendingIntent(android.R.id.background, WidgetActionReceiver.openApp(context, "/insights"))
        }
    }

    private fun streak(text: Context, days: Int): String? =
        if (days > 0) text.resources.getQuantityString(R.plurals.widget_streak, days, days) else null

    private fun RemoteViews.setTextOrHide(id: Int, value: String?) {
        setViewVisibility(id, if (value == null) View.GONE else View.VISIBLE)
        if (value != null) setTextViewText(id, value)
    }

    /** The next moment the picture changes without new data: midnight, or a
     * countdown ending or dropping under a day. */
    private fun scheduleNextRedraw(context: Context, snapshot: WidgetCache.Snapshot?) {
        val summary = snapshot?.summary ?: return
        val now = System.currentTimeMillis()
        val midnight = Calendar.getInstance().apply {
            add(Calendar.DAY_OF_YEAR, 1)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 5)
        }.timeInMillis
        val moments = summary.countdowns.flatMap { listOf(it.targetMillis, it.targetMillis - DateUtils.DAY_IN_MILLIS) }
        val next = (moments + midnight).filter { it > now }.minOrNull() ?: return
        WidgetScheduler.redrawAt(context, next + 1_000)
    }
}
