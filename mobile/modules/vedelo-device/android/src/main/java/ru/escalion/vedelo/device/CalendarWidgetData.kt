package ru.escalion.vedelo.device

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth

internal data class CalendarWidgetDay(
  val date: LocalDate,
  val inMonth: Boolean,
  val workCount: Int,
  val taskCount: Int,
)

internal data class CalendarWidgetAgendaRow(val label: String, val time: String, val isTask: Boolean)
internal data class CalendarWidgetAgenda(val rows: List<CalendarWidgetAgendaRow>, val total: Long)

internal object CalendarWidgetData {
  private const val maxAgendaRowsPerDay = 48
  private val timePattern = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")

  fun build(month: YearMonth, snapshot: JSONObject?): List<CalendarWidgetDay> {
    val countsByDate = snapshot?.optJSONObject("calendarDays")
    val first = month.atDay(1)
    val firstMonday = first.minusDays((first.dayOfWeek.value - 1).toLong())
    return List(42) { index ->
      val date = firstMonday.plusDays(index.toLong())
      val counts = countsByDate?.optJSONArray(date.toString())
      val inMonth = date.year == month.year && date.monthValue == month.monthValue
      CalendarWidgetDay(date, inMonth, counts.countAt(0), counts.countAt(1))
    }
  }

  fun agenda(day: LocalDate, snapshot: JSONObject?, showTitles: Boolean, workLabel: String): CalendarWidgetAgenda? {
    val index = snapshot?.optJSONObject("calendarAgenda") ?: return null
    val dateKey = day.toString()
    val entries = index.optJSONArray(dateKey)
    val rows = (0 until minOf(entries?.length() ?: 0, maxAgendaRowsPerDay)).mapNotNull { index ->
      val entry = entries?.optJSONArray(index) ?: return@mapNotNull null
      val isTask = when (entry.opt(0)) {
        "work" -> false
        "task" -> true
        else -> return@mapNotNull null
      }
      val time = (entry.opt(1) as? String).orEmpty().takeIf(timePattern::matches).orEmpty()
      val title = if (!showTitles) null else (entry.opt(2) as? String)?.trim()
        ?.takeIf { it.isNotEmpty() && it.length <= 112 && it.none { character -> character.isISOControl() } }
      CalendarWidgetAgendaRow(title ?: if (isTask) "Задача" else workLabel, time, isTask)
    }
    val counts = snapshot.optJSONObject("calendarDays")?.optJSONArray(dateKey)
    val total = maxOf(counts.countAt(0).toLong() + counts.countAt(1), rows.size.toLong())
    return CalendarWidgetAgenda(rows, total)
  }

  private fun JSONArray?.countAt(index: Int): Int {
    val value = this?.opt(index) as? Number ?: return 0
    val count = value.toInt()
    return if (count >= 0 && value.toDouble() == count.toDouble()) count else 0
  }
}
