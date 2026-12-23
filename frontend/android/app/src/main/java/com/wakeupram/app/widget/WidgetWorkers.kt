package com.wakeupram.app.widget

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONException

/** Fetches the shared summary once, then redraws every placed widget. */
class WidgetUpdateWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val context = applicationContext
        if (!WidgetKind.anyPlaced(context)) {
            WidgetScheduler.stop(context)
            return Result.success()
        }
        val session = WidgetSession.read(context)
        if (session != null) apply(context, session, WidgetApiClient(session).summary())
        WidgetRenderer.renderAll(context)
        // Always success: the problem is already on screen and the periodic
        // schedule is the retry. Failing here would only burn battery.
        return Result.success()
    }

    companion object {
        fun apply(context: Context, session: WidgetSession, result: WidgetApiClient.Result) {
            when (result) {
                is WidgetApiClient.Result.Ok -> try {
                    WidgetSummary.parse(result.body)
                    WidgetCache.store(context, session, result.body)
                } catch (e: JSONException) {
                    WidgetCache.setProblem(context, session, WidgetCache.Problem.SERVER)
                }
                WidgetApiClient.Result.Expired ->
                    WidgetCache.setProblem(context, session, WidgetCache.Problem.EXPIRED)
                WidgetApiClient.Result.Offline ->
                    WidgetCache.setProblem(context, session, WidgetCache.Problem.OFFLINE)
                WidgetApiClient.Result.ServerError, WidgetApiClient.Result.Rejected ->
                    WidgetCache.setProblem(context, session, WidgetCache.Problem.SERVER)
            }
        }
    }
}

/** Delivers queued taps in order. A tap leaves the queue only once the server
 * has accepted or definitively refused it. */
class WidgetActionWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val context = applicationContext
        val session = WidgetSession.read(context) ?: return Result.success()
        val client = WidgetApiClient(session)
        for (action in WidgetCache.read(context)?.pending.orEmpty()) {
            when (val result = client.send(action)) {
                is WidgetApiClient.Result.Ok -> {
                    WidgetCache.dequeue(context, action)
                    WidgetUpdateWorker.apply(context, session, result)
                }
                WidgetApiClient.Result.Rejected -> {
                    WidgetCache.dequeue(context, action)
                    WidgetScheduler.refreshNow(context)
                }
                WidgetApiClient.Result.Expired -> {
                    WidgetUpdateWorker.apply(context, session, result)
                    WidgetRenderer.renderAll(context)
                    return Result.success()
                }
                WidgetApiClient.Result.Offline, WidgetApiClient.Result.ServerError -> {
                    WidgetRenderer.renderAll(context)
                    return Result.retry()
                }
            }
        }
        WidgetRenderer.renderAll(context)
        return Result.success()
    }
}

/** Redraws from cache when the date changes or a countdown reaches zero. */
class WidgetRedrawWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        WidgetRenderer.renderAll(applicationContext)
        WidgetScheduler.refreshNow(applicationContext)
        return Result.success()
    }
}
