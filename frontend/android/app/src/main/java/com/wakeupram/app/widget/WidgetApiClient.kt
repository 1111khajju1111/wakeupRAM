package com.wakeupram.app.widget

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** One small authenticated client for all five widgets. HttpURLConnection is
 * enough for two request shapes and adds nothing to the APK. Call off the
 * main thread. */
class WidgetApiClient(private val session: WidgetSession) {
    sealed class Result {
        class Ok(val body: String) : Result()

        /** Session ended on the server: signed out, expired or account deleted. */
        object Expired : Result()

        /** The request itself was refused (habit deleted, day too old). Retrying can't help. */
        object Rejected : Result()

        /** No network, timeout. */
        object Offline : Result()

        /** 5xx or rate limited: worth trying again later. */
        object ServerError : Result()
    }

    fun summary(): Result = request("GET", "/api/v1/widgets/summary", null)

    fun send(action: PendingAction): Result = when (action.kind) {
        PendingAction.HABIT -> request(
            "POST",
            "/api/v1/widgets/habits/${action.id}/complete",
            JSONObject().put("completed_on", action.day),
        )
        else -> request(
            "POST",
            "/api/v1/widgets/water",
            JSONObject().put("amount_ml", action.amountMl).put("request_id", action.id),
        )
    }

    private fun request(method: String, path: String, body: JSONObject?): Result {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(session.apiBaseUrl + path).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                // Long enough for a sleeping free-tier server to wake up.
                connectTimeout = 15_000
                readTimeout = 45_000
                instanceFollowRedirects = false // never forward the token elsewhere
                setRequestProperty("Authorization", "Bearer ${session.token}")
                setRequestProperty("Accept", "application/json")
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
            }
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray()) }
            classify(connection.responseCode) {
                connection.inputStream.bufferedReader().use { it.readText() }
            }
        } catch (e: IOException) {
            Result.Offline
        } finally {
            connection?.disconnect()
        }
    }

    companion object {
        fun classify(status: Int, readBody: () -> String): Result = when (status) {
            in 200..299 -> Result.Ok(readBody())
            401 -> Result.Expired
            408, 429 -> Result.ServerError
            in 400..499 -> Result.Rejected
            else -> Result.ServerError
        }
    }
}
