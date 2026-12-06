package ru.escalion.vedelo.device

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class UpcomingWidgetDataTest {
  private val zone = ZoneId.of("America/Los_Angeles")
  private val now = Instant.parse("2026-12-06T10:00:00Z")

  @Test fun ordersDatedDraftsAndActiveEventsByStartAndKeepsOngoingEvents() {
    val snapshot = snapshot(
      event("later", "2026-12-06T17:30:00Z", status = "draft"),
      event("closed", "2026-12-06T17:00:00Z", status = "closed"),
      event("canceled", "2026-12-06T17:00:00Z", status = "canceled"),
      event("ongoing", "2026-12-06T09:00:00Z", end = "2026-12-06T11:00:00Z"),
      event("elapsed", "2026-12-06T08:30:00Z"),
      event("undated", null),
    )

    val rows = UpcomingWidgetData.build(snapshot, now, zone, false, "Мероприятие")
    assertEquals(listOf("local-ongoing", "local-later"), rows.map { it.id })
    assertEquals(listOf("01:00", "09:30"), rows.map { it.time })
    assertEquals(listOf(false, true), rows.map { it.isDraft })
    assertTrue(rows.all { it.label == "Мероприятие" })
  }

  @Test fun preservesAllDayDateAndIncludesItDuringItsLocalDay() {
    val snapshot = snapshot(
      event("timed", "2026-12-06T17:00:00Z"),
      event("all-day", "2026-12-06T00:00:00Z").put("widgetStartDay", "2026-12-06").put("widgetEndDay", "2026-12-06"),
      event("last-month", "2026-11-30T00:00:00Z").put("widgetStartDay", "2026-11-30").put("widgetEndDay", "2026-11-30"),
      event("next-year", "2027-01-01T00:00:00Z").put("widgetStartDay", "2027-01-01").put("widgetEndDay", "2027-01-01"),
    )
    val rows = UpcomingWidgetData.build(snapshot, now, zone, false, "Заказ")
    assertEquals(listOf("local-all-day", "local-timed", "local-next-year"), rows.map { it.id })
    assertTrue(rows[0].date.startsWith("6 "))
    assertEquals("", rows[0].time)
    assertTrue(rows[2].date.endsWith("2027"))
    assertEquals(listOf("local-next-year"),
      UpcomingWidgetData.build(snapshot, Instant.parse("2026-12-07T08:00:00Z"), zone, false, "Заказ").map { it.id })
  }

  @Test fun protectsLabelsAndRecoversFromMalformedMetadata() {
    val decorated = "<strong>Свадьба</strong>\tВечером\u202e <script>скрыто</script>"
    val snapshot = snapshot(
      event("title", "2026-12-06T17:00:00Z").put("title", decorated).put("description", "Личные сведения"),
      event("bad-id", "2026-12-06T17:00:00Z").put("id", "invalid/route"),
      event("bad-start", "2026-12-06T17:00:00Z").put("start", "1796576400000"),
      event("bad-day", "2026-12-06T17:00:00Z").put("widgetStartDay", "2026-02-31"),
      event("bad-end", "2026-12-06T18:00:00Z", end = "2026-12-05T17:00:00Z").put("title", "😀".repeat(90)),
    )
    val visible = UpcomingWidgetData.build(snapshot, now, zone, true, "Заказ")
    assertEquals(listOf("Свадьба Вечером", "😀".repeat(55) + "…"), visible.map { it.label })
    assertFalse(visible.toString().contains("Личные сведения"))
    assertEquals(List(2) { "Заказ" }, UpcomingWidgetData.build(snapshot, now, zone, false, "Заказ").map { it.label })
  }

  @Test fun returnsAllEligibleEntriesForTheProviderToPageBySize() {
    val rows = UpcomingWidgetData.build(
      snapshot(*(0..60).reversed().map { event(it.toString().padStart(2, '0'), "2026-12-06T17:00:00Z") }.toTypedArray()),
      now, zone, false, "Заказ",
    )
    assertEquals(61, rows.size)
    assertEquals("local-00", rows.first().id)
    assertEquals("local-60", rows.last().id)
  }

  private fun snapshot(vararg rows: JSONObject) = JSONObject().put("events", JSONArray(rows.toList()))

  private fun event(
    id: String,
    start: String?,
    status: String = "active",
    end: String? = start,
  ) = JSONObject()
    .put("id", "local-$id")
    .put("status", status)
    .put("start", start?.let { Instant.parse(it).toEpochMilli() } ?: 0L)
    .put("end", end?.let { Instant.parse(it).toEpochMilli() } ?: 0L)
}
