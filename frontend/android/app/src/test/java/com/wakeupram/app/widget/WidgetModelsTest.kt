package com.wakeupram.app.widget

import org.json.JSONException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetModelsTest {
    /** Written by backend/tests/test_widget_contract.py from a live response,
     * so a backend change that would break the widgets fails one side's tests. */
    private val body: String = javaClass.classLoader!!.getResource("widget_summary.json")!!.readText()
    private val summary = WidgetSummary.parse(body)

    @Test
    fun readsTheBackendResponse() {
        assertEquals("Ship it", summary.mission.title)
        assertEquals(1, summary.mission.totalTasks)
        assertEquals("Exam", summary.countdowns.single().title)
        assertEquals(1_893_492_000_000L, summary.countdowns.single().targetMillis)
        assertEquals(listOf("Read", "Walk"), summary.habits.items.map { it.title })
        assertEquals(setOf("water", "workout", "sleep"), summary.health.enabled)
        assertEquals(500, summary.health.waterMl)
        assertNull(summary.health.sleepMinutes)
        assertNull(summary.insight)
    }

    @Test
    fun anUnexpectedShapeIsAnErrorNotAnEmptyWidget() {
        assertThrows(JSONException::class.java) { WidgetSummary.parse("{}") }
        assertThrows(JSONException::class.java) { WidgetSummary.parse("<html>") }
    }

    @Test
    fun aTapShowsAtOnce() {
        val habit = summary.habits.items.first { !it.completed }
        val after = summary.withPending(listOf(PendingAction.habit(habit.id, summary.localDate)))
        assertTrue(after.habits.items.first { it.id == habit.id }.completed)
        assertEquals(summary.habits.completed + 1, after.habits.completed)
        assertEquals(100, after.habits.percent)
    }

    @Test
    fun aTapAlreadyConfirmedByTheServerIsNotCountedTwice() {
        val done = summary.habits.items.first { it.completed }
        val after = summary.withPending(listOf(PendingAction.habit(done.id, summary.localDate)))
        assertEquals(summary.habits, after.habits)
    }

    @Test
    fun pendingWaterAddsUpAndCanMeetTheGoal() {
        val taps = List(2) { PendingAction.water("request-$it", summary.localDate, 250) }
        val after = summary.withPending(taps)
        assertEquals(1000, after.health.waterMl)
        assertEquals(summary.health.goalsMet + 1, after.health.goalsMet)
    }

    @Test
    fun yesterdaysTapsDoNotLeakIntoToday() {
        assertSame(summary, summary.withPending(listOf(PendingAction.water("r", "2000-01-01", 250))))
    }

    @Test
    fun queuedTapsSurviveStorage() {
        val queue = listOf(PendingAction.habit("h", "2027-01-01"), PendingAction.water("r", "2027-01-01", 250))
        assertEquals(queue, PendingAction.parseList(PendingAction.toJsonArray(queue)))
        assertTrue(PendingAction.parseList("broken").isEmpty())
        assertTrue(PendingAction.parseList(null).isEmpty())
    }

    @Test
    fun sessionMustBeComplete() {
        assertNull(WidgetSession.parse(null))
        assertNull(WidgetSession.parse("{\"token\":\"t\"}"))
        assertNull(WidgetSession.parse("{\"token\":\"\",\"userId\":\"u\",\"apiBaseUrl\":\"https://x\"}"))
        val session = WidgetSession.parse("{\"token\":\"t\",\"userId\":\"u\",\"apiBaseUrl\":\"https://x/\"}")
        assertEquals("https://x", session?.apiBaseUrl)
    }

    @Test
    fun statusCodesDecideWhetherATapIsRetried() {
        fun kind(status: Int) = WidgetApiClient.classify(status) { "" }
        assertTrue(kind(200) is WidgetApiClient.Result.Ok)
        assertSame(WidgetApiClient.Result.Expired, kind(401))
        assertSame(WidgetApiClient.Result.Rejected, kind(404))
        assertSame(WidgetApiClient.Result.ServerError, kind(429))
        assertSame(WidgetApiClient.Result.ServerError, kind(503))
    }

    @Test
    fun habitRowsFitTheWidgetHeight() {
        assertEquals(1, WidgetRenderer.habitRows(60))
        assertEquals(1, WidgetRenderer.habitRows(104))
        assertEquals(3, WidgetRenderer.habitRows(184))
        assertEquals(5, WidgetRenderer.habitRows(900))
    }
}
