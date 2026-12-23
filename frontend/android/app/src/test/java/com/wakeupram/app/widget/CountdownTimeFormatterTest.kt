package com.wakeupram.app.widget

import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CountdownTimeFormatterTest {
    private val noon = 1_798_977_600_000L // 2027-01-03T12:00:00Z

    @Test
    fun parsesEveryShapeTheBackendSends() {
        for (iso in listOf(
            "2027-01-03T12:00:00Z",
            "2027-01-03T12:00:00+00:00",
            "2027-01-03T17:30:00+05:30",
        )) {
            assertEquals(iso, noon, CountdownTimeFormatter.parseIso(iso))
        }
    }

    @Test
    fun microsecondsAreNotReadAsMinutes() {
        assertEquals(noon, CountdownTimeFormatter.parseIso("2027-01-03T12:00:00.999999Z"))
    }

    @Test
    fun rejectsNonsense() {
        assertNull(CountdownTimeFormatter.parseIso("soon"))
        assertNull(CountdownTimeFormatter.parseIso("2027-13-40T12:00:00Z"))
    }

    @Test
    fun splitsTimeLeft() {
        val left = CountdownTimeFormatter.remaining(noon, noon - ((2 * 24 + 3) * 60 + 4) * 60_000L)
        assertEquals(CountdownTimeFormatter.Remaining(2, 3, 4), left)
        assertNull(CountdownTimeFormatter.remaining(noon, noon))
        assertNull(CountdownTimeFormatter.remaining(noon, noon + 1))
    }

    @Test
    fun localDateFollowsTheZone() {
        val evening = CountdownTimeFormatter.parseIso("2027-01-03T20:00:00Z")!!
        assertEquals("2027-01-03", CountdownTimeFormatter.localDate(evening, TimeZone.getTimeZone("UTC")))
        assertEquals("2027-01-04", CountdownTimeFormatter.localDate(evening, TimeZone.getTimeZone("Asia/Kolkata")))
    }
}
