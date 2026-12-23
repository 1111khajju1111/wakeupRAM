package com.wakeupram.app.widget

import org.json.JSONArray
import org.json.JSONObject

/** Mirrors backend/app/schemas/widget.py. Null means "nothing recorded". */
data class WidgetSummary(
    val userId: String,
    val localDate: String,
    val language: String,
    val mission: Mission,
    val countdowns: List<Countdown>,
    val habits: Habits,
    val health: Health,
    val insightEnabled: Boolean,
    val insight: Insight?,
) {
    data class Mission(
        val title: String?,
        val completed: Boolean,
        val completedTasks: Int,
        val totalTasks: Int,
        val progressPercent: Int,
        val streakDays: Int,
    )

    data class Countdown(val id: String, val title: String, val targetMillis: Long, val priority: String)

    data class Habit(val id: String, val title: String, val completed: Boolean, val streakDays: Int)

    data class Habits(val items: List<Habit>, val completed: Int, val total: Int, val percent: Int)

    data class Health(
        val enabled: Set<String>,
        val waterMl: Int?,
        val waterGoalMl: Int?,
        val workoutMinutes: Int?,
        val workoutGoalMinutes: Int?,
        val sleepMinutes: Int?,
        val sleepGoalMinutes: Int?,
        val goalsMet: Int,
        val goalsSet: Int,
    )

    data class Insight(
        val basis: String,
        val observation: String,
        val suggestion: String,
        val confidencePercent: Int?,
    )

    companion object {
        /** Throws JSONException if the server's shape isn't what we expect. */
        fun parse(body: String): WidgetSummary {
            val json = JSONObject(body)
            val mission = json.getJSONObject("mission")
            val habits = json.getJSONObject("habits")
            val health = json.getJSONObject("health")
            return WidgetSummary(
                userId = json.getString("user_id"),
                localDate = json.getString("local_date"),
                language = json.getString("language"),
                mission = Mission(
                    title = mission.stringOrNull("title"),
                    completed = mission.getBoolean("completed"),
                    completedTasks = mission.getInt("completed_tasks"),
                    totalTasks = mission.getInt("total_tasks"),
                    progressPercent = mission.getInt("progress_percent"),
                    streakDays = mission.getInt("streak_days"),
                ),
                countdowns = json.getJSONArray("countdowns").objects().mapNotNull { item ->
                    CountdownTimeFormatter.parseIso(item.getString("target_datetime"))?.let { target ->
                        Countdown(item.getString("id"), item.getString("title"), target, item.getString("priority"))
                    }
                },
                habits = Habits(
                    items = habits.getJSONArray("items").objects().map {
                        Habit(it.getString("id"), it.getString("title"), it.getBoolean("completed"), it.getInt("streak_days"))
                    },
                    completed = habits.getInt("completed"),
                    total = habits.getInt("total"),
                    percent = habits.getInt("percent"),
                ),
                health = Health(
                    enabled = health.getJSONArray("enabled").let { array ->
                        (0 until array.length()).map(array::getString).toSet()
                    },
                    waterMl = health.intOrNull("water_ml"),
                    waterGoalMl = health.intOrNull("water_goal_ml"),
                    workoutMinutes = health.intOrNull("workout_minutes"),
                    workoutGoalMinutes = health.intOrNull("workout_goal_minutes"),
                    sleepMinutes = health.intOrNull("sleep_minutes"),
                    sleepGoalMinutes = health.intOrNull("sleep_goal_minutes"),
                    goalsMet = health.getInt("goals_met"),
                    goalsSet = health.getInt("goals_set"),
                ),
                insightEnabled = json.getBoolean("insight_enabled"),
                insight = if (json.isNull("insight")) null else json.getJSONObject("insight").let {
                    Insight(
                        it.getString("basis"),
                        it.getString("observation"),
                        it.getString("suggestion"),
                        it.intOrNull("confidence_percent"),
                    )
                },
            )
        }

        private fun JSONObject.stringOrNull(key: String): String? = if (isNull(key)) null else getString(key)

        private fun JSONObject.intOrNull(key: String): Int? = if (isNull(key)) null else getInt(key)

        private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)
    }
}

/** A tap waiting to reach the server. Both kinds are idempotent there, so
 * sending one twice is harmless. */
data class PendingAction(val kind: String, val id: String, val day: String, val amountMl: Int) {
    fun toJson(): JSONObject =
        JSONObject().put("kind", kind).put("id", id).put("day", day).put("amount_ml", amountMl)

    companion object {
        const val HABIT = "habit"
        const val WATER = "water"

        fun habit(habitId: String, day: String) = PendingAction(HABIT, habitId, day, 0)

        fun water(requestId: String, day: String, amountMl: Int) = PendingAction(WATER, requestId, day, amountMl)

        fun parseList(raw: String?): List<PendingAction> = try {
            val array = JSONArray(raw ?: "[]")
            (0 until array.length()).map { index ->
                array.getJSONObject(index).let {
                    PendingAction(it.getString("kind"), it.getString("id"), it.getString("day"), it.getInt("amount_ml"))
                }
            }
        } catch (e: org.json.JSONException) {
            emptyList()
        }

        fun toJsonArray(actions: List<PendingAction>): String =
            JSONArray().apply { actions.forEach { put(it.toJson()) } }.toString()
    }
}

/** What the widgets show right after a tap, before the server has answered. */
fun WidgetSummary.withPending(actions: List<PendingAction>): WidgetSummary {
    val today = actions.filter { it.day == localDate }
    if (today.isEmpty()) return this

    val tapped = today.filter { it.kind == PendingAction.HABIT }.map { it.id }.toSet()
    val items = habits.items.map { habit ->
        if (habit.id in tapped && !habit.completed) {
            habit.copy(completed = true, streakDays = habit.streakDays + 1)
        } else {
            habit
        }
    }
    val done = items.count { it.completed }

    val addedWater = today.filter { it.kind == PendingAction.WATER }.sumOf { it.amountMl }
    val water = if (addedWater > 0) (health.waterMl ?: 0) + addedWater else health.waterMl
    val goal = health.waterGoalMl
    val newlyMet = goal != null && (health.waterMl ?: 0) < goal && (water ?: 0) >= goal

    return copy(
        habits = habits.copy(
            items = items,
            completed = done,
            percent = if (items.isEmpty()) 0 else Math.round(100f * done / items.size),
        ),
        health = health.copy(waterMl = water, goalsMet = health.goalsMet + if (newlyMet) 1 else 0),
    )
}
