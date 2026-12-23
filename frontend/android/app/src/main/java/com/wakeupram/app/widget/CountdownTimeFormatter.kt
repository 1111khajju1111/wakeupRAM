package com.wakeupram.app.widget

import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/** Date parsing and the day/hour/minute breakpoints shared with
 * src/features/countdowns/CountdownsScreen.tsx. No Android dependencies, so
 * it is covered by plain JVM tests. */
object CountdownTimeFormatter {
    data class Remaining(val days: Long, val hours: Long, val minutes: Long)

    private val FRACTION = Regex("\\.\\d+")

    /** ISO 8601 with an offset or Z. Fractional seconds are dropped first:
     * SimpleDateFormat reads ".123456" as 123456 milliseconds, two minutes off. */
    fun parseIso(iso: String): Long? = try {
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US)
            .apply { isLenient = false }
            .parse(iso.replace(FRACTION, ""))
            ?.time
    } catch (e: ParseException) {
        null
    }

    /** Null once the moment has passed. */
    fun remaining(targetMillis: Long, nowMillis: Long): Remaining? {
        val left = targetMillis - nowMillis
        if (left <= 0) return null
        val minutes = left / 60_000
        return Remaining(minutes / 1440, (minutes % 1440) / 60, minutes % 60)
    }

    fun localDate(nowMillis: Long, zone: TimeZone = TimeZone.getDefault()): String =
        SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }.format(nowMillis)
}
