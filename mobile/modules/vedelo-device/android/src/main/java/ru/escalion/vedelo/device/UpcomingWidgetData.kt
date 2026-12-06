package ru.escalion.vedelo.device

import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Locale

internal data class UpcomingWidgetRow(
  val id: String,
  val date: String,
  val time: String,
  val label: String,
  val isDraft: Boolean,
)

internal object UpcomingWidgetData {
  private val russian = Locale.forLanguageTag("ru-RU")
  private val dateFormat = DateTimeFormatter.ofPattern("d MMM", russian)
  private val dateWithYearFormat = DateTimeFormatter.ofPattern("d MMM yyyy", russian)
  private val timeFormat = DateTimeFormatter.ofPattern("HH:mm", russian)
  private val eventId = Regex("(?:[a-f0-9]{24}|local-[a-z0-9-]{1,100})", RegexOption.IGNORE_CASE)
  private val dateKey = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
  private val maxTimestamp = Instant.parse("9999-12-31T23:59:59.999Z").toEpochMilli()
  private val scriptOrStyle = Regex("<(script|style)\\b[^>]*>.*?</\\1>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
  private val markup = Regex("<[^>]*>")
  private val spacing = Regex("[\\p{Cc}\\p{Z}\\s\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]+")

  private data class Entry(
    val id: String,
    val start: Instant,
    val startDay: LocalDate?,
    val isDraft: Boolean,
    val title: String?,
  )

  fun build(snapshot: JSONObject?, now: Instant, zone: ZoneId, showTitles: Boolean, workLabel: String): List<UpcomingWidgetRow> {
    val currentYear = now.atZone(zone).year
    return CallerLookup.objects(snapshot?.optJSONArray("events"))
      .mapNotNull { event -> entry(event, now, zone, showTitles) }
      .sortedWith(compareBy<Entry> { it.start }.thenBy { it.id })
      .map { event ->
        val start = event.start.atZone(zone)
        val day = event.startDay ?: start.toLocalDate()
        val date = if (day.year == currentYear) dateFormat else dateWithYearFormat
        UpcomingWidgetRow(
          id = event.id,
          date = day.format(date),
          time = if (event.startDay == null) start.format(timeFormat) else "",
          label = event.title ?: workLabel,
          isDraft = event.isDraft,
        )
      }
  }

  private fun entry(event: JSONObject, now: Instant, zone: ZoneId, showTitles: Boolean): Entry? {
    val id = (event.opt("id") as? String)?.takeIf(eventId::matches) ?: return null
    val draft = when (event.opt("status")) {
      "draft" -> true
      "active" -> false
      else -> return null
    }

    val startDay = event.localDay("widgetStartDay")
    val start = if (event.has("widgetStartDay")) startDay?.atStartOfDay(zone)?.toInstant() else event.instant("start")
    if (start == null) return null
    val explicitEnd = if (event.has("widgetEndDay")) {
      event.localDay("widgetEndDay")?.endOfDay(zone)
    } else {
      event.instant("end")
    }
    val end = explicitEnd?.takeUnless { it.isBefore(start) } ?: startDay?.endOfDay(zone) ?: start
    if (end.isBefore(now)) return null

    return Entry(id, start, startDay, draft, if (showTitles) event.safeTitle() else null)
  }

  private fun LocalDate.endOfDay(zone: ZoneId) = plusDays(1).atStartOfDay(zone).toInstant().minusNanos(1)

  private fun JSONObject.localDay(key: String): LocalDate? {
    val value = (opt(key) as? String)?.takeIf(dateKey::matches) ?: return null
    return try {
      LocalDate.parse(value).takeIf { it.year >= 1 }
    } catch (_: DateTimeParseException) {
      null
    }
  }

  private fun JSONObject.instant(key: String): Instant? {
    val value = opt(key) as? Number ?: return null
    val millis = value.toLong()
    return millis.takeIf { it in 1..maxTimestamp && it.toDouble() == value.toDouble() }?.let(Instant::ofEpochMilli)
  }

  private fun JSONObject.safeTitle(): String? {
    val value = (opt("title") as? String)?.replace(scriptOrStyle, " ")
      ?.replace(markup, " ")?.replace(spacing, " ")?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return if (value.codePointCount(0, value.length) > 56) {
      value.substring(0, value.offsetByCodePoints(0, 55)) + "…"
    } else value
  }
}
