package com.wakeupram.app.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Runs on a phone or emulator: ./gradlew :app:connectedDebugAndroidTest
 * Inflates every widget the way a launcher does, which is where an
 * unsupported view or a bad resource would show "Can't load widget". */
@RunWith(AndroidJUnit4::class)
class WidgetsOnDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context: Context = instrumentation.targetContext

    private fun signIn(token: String = "token"): WidgetSession {
        val fixture = JSONObject(body())
        val session = JSONObject()
            .put("token", token).put("userId", fixture.getString("user_id")).put("apiBaseUrl", "https://example.invalid")
        context.getSharedPreferences(WidgetSession.PREFERENCES_FILE, Context.MODE_PRIVATE)
            .edit().putString(WidgetSession.KEY, session.toString()).commit()
        return WidgetSession.read(context)!!
    }

    private fun body(): String {
        val raw = instrumentation.context.assets.open("widget_summary.json").bufferedReader().use { it.readText() }
        return JSONObject(raw)
            .put("local_date", CountdownTimeFormatter.localDate(System.currentTimeMillis())).toString()
    }

    @After
    fun signOut() {
        context.getSharedPreferences(WidgetSession.PREFERENCES_FILE, Context.MODE_PRIVATE)
            .edit().remove(WidgetSession.KEY).commit()
        WidgetCache.clear(context)
    }

    /** All visible text of a widget, after really inflating it. */
    private fun textOf(kind: WidgetKind): String {
        val done = CountDownLatch(1)
        val found = StringBuilder()
        var failure: Throwable? = null
        Handler(Looper.getMainLooper()).post {
            try {
                val manager = AppWidgetManager.getInstance(context)
                val views = WidgetRenderer.build(context, context, manager, kind, 0, WidgetCache.read(context))
                collect(views.apply(context, FrameLayout(context)), found)
            } catch (e: Throwable) {
                failure = e
            }
            done.countDown()
        }
        assertTrue(done.await(10, TimeUnit.SECONDS))
        failure?.let { throw AssertionError("$kind can't be shown", it) }
        return found.toString()
    }

    private fun collect(view: View, into: StringBuilder) {
        if (view.visibility != View.VISIBLE) return
        if (view is TextView) into.append(view.text).append('\n')
        if (view is ViewGroup) for (index in 0 until view.childCount) collect(view.getChildAt(index), into)
    }

    @Test
    fun allFiveAreInTheWidgetPicker() {
        val ours = AppWidgetManager.getInstance(context).installedProviders
            .filter { it.provider.packageName == context.packageName }
        assertEquals(WidgetKind.values().map { it.provider.name }.toSet(), ours.map { it.provider.className }.toSet())
        assertTrue(ours.all { it.previewImage != 0 })
    }

    @Test
    fun everyWidgetShowsTheAccountsData() {
        val session = signIn()
        WidgetCache.store(context, session, body())
        assertTrue(textOf(WidgetKind.MISSION).contains("Ship it"))
        assertTrue(textOf(WidgetKind.COUNTDOWN).contains("Exam"))
        assertTrue(textOf(WidgetKind.HABITS).contains("Read"))
        assertTrue(textOf(WidgetKind.HEALTH).contains("500"))
        assertTrue(textOf(WidgetKind.INSIGHT).isNotBlank())
    }

    @Test
    fun everyWidgetHasEveryOtherState() {
        val states = mutableListOf(WidgetKind.values().map(::textOf)) // signed out
        val session = signIn()
        states += WidgetKind.values().map(::textOf) // loading
        for (problem in listOf(WidgetCache.Problem.OFFLINE, WidgetCache.Problem.SERVER, WidgetCache.Problem.EXPIRED)) {
            WidgetCache.setProblem(context, session, problem)
            states += WidgetKind.values().map(::textOf)
        }
        assertTrue(states.flatten().all { it.isNotBlank() })
        assertEquals("each state reads differently", states.size, states.toSet().size)
    }

    @Test
    fun nothingPrivateIsLeftAfterSignOutOrAccountSwitch() {
        WidgetCache.store(context, signIn("first"), body())
        signIn("second")
        assertNull(WidgetCache.read(context)!!.summary)
        assertFalse(textOf(WidgetKind.MISSION).contains("Ship it"))

        WidgetCache.store(context, signIn("second"), body())
        context.getSharedPreferences(WidgetSession.PREFERENCES_FILE, Context.MODE_PRIVATE)
            .edit().remove(WidgetSession.KEY).commit()
        assertFalse(textOf(WidgetKind.MISSION).contains("Ship it"))
        assertNull(WidgetCache.read(context))
    }

    @Test
    fun anAnswerForTheOldAccountIsDropped() {
        val old = signIn("old")
        signIn("new")
        WidgetCache.store(context, old, body())
        assertNull(WidgetCache.read(context)!!.summary)
    }

    @Test
    fun aDoubleTapQueuesOneAction() {
        signIn()
        val action = PendingAction.habit("habit", "2027-01-01")
        assertTrue(WidgetCache.enqueue(context, action))
        assertFalse(WidgetCache.enqueue(context, action))
        WidgetCache.dequeue(context, action)
        assertTrue(WidgetCache.read(context)!!.pending.isEmpty())
    }
}
