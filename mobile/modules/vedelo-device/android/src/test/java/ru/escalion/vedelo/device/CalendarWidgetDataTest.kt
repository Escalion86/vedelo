package ru.escalion.vedelo.device

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth

class CalendarWidgetDataTest {
  @Test fun laysOutSixWeeksStartingOnMondayAndIncludesLeapDay() {
    val days = CalendarWidgetData.build(YearMonth.of(2028, 2), null)

    assertEquals(42, days.size)
    assertEquals(DayOfWeek.MONDAY, days.first().date.dayOfWeek)
    assertEquals(LocalDate.of(2028, 1, 31), days.first().date)
    assertEquals(LocalDate.of(2028, 3, 12), days.last().date)
    assertEquals(29, days.count { it.inMonth })
    assertTrue(days.single { it.date.isEqual(LocalDate.of(2028, 2, 29)) }.inMonth)
  }

  @Test fun showsWorkAndTaskCountsAcrossTheYearBoundary() {
    val snapshot = JSONObject("""{"calendarDays":{"2026-12-31":[1,0],"2027-01-01":[2,3],"2027-02-01":[0,2]}}""")
    val days = CalendarWidgetData.build(YearMonth.of(2027, 1), snapshot)

    assertEquals(CalendarWidgetDay(LocalDate.of(2026, 12, 31), false, 1, 0), days[3])
    assertEquals(CalendarWidgetDay(LocalDate.of(2027, 1, 1), true, 2, 3), days[4])
    assertEquals(CalendarWidgetDay(LocalDate.of(2027, 2, 1), false, 0, 2), days[35])
  }

  @Test fun leavesOlderSnapshotsAndInvalidCountsEmpty() {
    val month = YearMonth.of(2026, 11)
    val legacy = JSONObject("""{"events":[{"start":1700000000000}]}""")
    assertFalse(CalendarWidgetData.build(month, legacy).any { it.workCount > 0 || it.taskCount > 0 })

    val invalid = JSONObject("""{"calendarDays":{"2026-11-01":[-1,"2"],"2026-11-02":[1.5,4294967297]}}""")
    assertFalse(CalendarWidgetData.build(month, invalid).any { it.workCount > 0 || it.taskCount > 0 })
  }

  @Test fun hidesTitlesByDefaultAndKeepsTheCountWhenRowsAreLimited() {
    val day = LocalDate.of(2026, 11, 28)
    val snapshot = JSONObject("""
      {"calendarDays":{"2026-11-28":[7,2]},"calendarAgenda":{"2026-11-28":[
        ["work","","Замер кухни"],["task","13:30","Отправить смету"]
      ]}}
    """.trimIndent())
    assertEquals(CalendarWidgetAgenda(listOf(
      CalendarWidgetAgendaRow("Заказ", "", false),
      CalendarWidgetAgendaRow("Задача", "13:30", true),
    ), 9L), CalendarWidgetData.agenda(day, snapshot, false, "Заказ"))
    assertEquals(listOf("Замер кухни", "Отправить смету"),
      CalendarWidgetData.agenda(day, snapshot, true, "Заказ")?.rows?.map { it.label })
  }

  @Test fun distinguishesLegacySnapshotFromKnownEmptyDayAndIgnoresMalformedRows() {
    val day = LocalDate.of(2026, 11, 28)
    assertNull(CalendarWidgetData.agenda(day, JSONObject("""{"calendarDays":{}}"""), false, "Мероприятие"))
    assertEquals(CalendarWidgetAgenda(emptyList(), 0L),
      CalendarWidgetData.agenda(day, JSONObject("""{"calendarAgenda":{}}"""), false, "Мероприятие"))
    val snapshot = JSONObject("""
      {"calendarAgenda":{"2026-11-28":[["other","12:00","Лишнее"],["work","25:00",{"value":"Неверно"}]]}}
    """.trimIndent())
    assertEquals(CalendarWidgetAgenda(listOf(CalendarWidgetAgendaRow("Мероприятие", "", false)), 1L),
      CalendarWidgetData.agenda(day, snapshot, true, "Мероприятие"))
  }
}
