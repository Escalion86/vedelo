package ru.escalion.vedelo.device

import android.app.PendingIntent
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

internal enum class CalendarWidgetTheme(val label: Int, val icon: Int) {
  SYSTEM(R.string.vedelo_calendar_widget_theme_system, R.drawable.vedelo_calendar_widget_theme_system),
  LIGHT(R.string.vedelo_calendar_widget_theme_light, R.drawable.vedelo_calendar_widget_theme_light),
  DARK(R.string.vedelo_calendar_widget_theme_dark, R.drawable.vedelo_calendar_widget_theme_dark);

  fun next(): CalendarWidgetTheme = when (this) {
    SYSTEM -> LIGHT
    LIGHT -> DARK
    DARK -> SYSTEM
  }
}

internal object CalendarWidgetView {
  private val fullDate = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.forLanguageTag("ru-RU"))

  fun render(
    context: Context,
    title: String,
    days: List<CalendarWidgetDay>,
    today: LocalDate,
    workLabel: String,
    status: String?,
    theme: CalendarWidgetTheme,
    themeAction: PendingIntent,
    previous: PendingIntent,
    next: PendingIntent,
    openDay: (LocalDate) -> PendingIntent,
  ): RemoteViews {
    val packageName = context.packageName
    val tasksLabel = context.getString(R.string.vedelo_calendar_widget_tasks)
    val palette = Palette(context, theme)
    val hasStatus = !status.isNullOrBlank()
    val showLegend = !hasStatus || days.any { it.workCount > 0 || it.taskCount > 0 }
    val views = RemoteViews(packageName, R.layout.vedelo_calendar_widget)
    palette.decorateChrome(views, themeAction)
    views.setTextViewText(R.id.vedelo_calendar_month, title)
    palette.text(views, R.id.vedelo_calendar_month, R.color.vedelo_calendar_widget_text)
    views.setTextViewText(R.id.vedelo_calendar_work_legend, workLabel)
    palette.text(views, R.id.vedelo_calendar_work_legend, R.color.vedelo_calendar_widget_muted)
    palette.text(views, R.id.vedelo_calendar_task_legend, R.color.vedelo_calendar_widget_muted)
    palette.tint(views, R.id.vedelo_calendar_work_marker, R.color.vedelo_calendar_widget_work_text)
    palette.tint(views, R.id.vedelo_calendar_task_marker, R.color.vedelo_calendar_widget_task_text)
    views.setTextViewText(R.id.vedelo_calendar_status, status.orEmpty())
    palette.text(views, R.id.vedelo_calendar_status, R.color.vedelo_calendar_widget_muted)
    views.setViewVisibility(R.id.vedelo_calendar_status, if (hasStatus) View.VISIBLE else View.GONE)
    views.setViewVisibility(R.id.vedelo_calendar_legend, if (showLegend) View.VISIBLE else View.GONE)
    views.setOnClickPendingIntent(R.id.vedelo_calendar_previous, previous)
    views.setOnClickPendingIntent(R.id.vedelo_calendar_next, next)
    palette.tint(views, R.id.vedelo_calendar_previous)
    palette.tint(views, R.id.vedelo_calendar_next)

    views.removeAllViews(R.id.vedelo_calendar_weekdays)
    for (label in context.resources.getStringArray(R.array.vedelo_calendar_widget_weekdays)) {
      val weekday = RemoteViews(packageName, R.layout.vedelo_calendar_widget_weekday)
      weekday.setTextViewText(R.id.vedelo_calendar_weekday, label)
      palette.text(weekday, R.id.vedelo_calendar_weekday, R.color.vedelo_calendar_widget_muted)
      views.addView(R.id.vedelo_calendar_weekdays, weekday)
    }

    views.removeAllViews(R.id.vedelo_calendar_grid)
    for (week in days.chunked(7)) {
      val row = RemoteViews(packageName, R.layout.vedelo_calendar_widget_week)
      for (day in week) {
        val cell = RemoteViews(packageName, R.layout.vedelo_calendar_widget_cell)
        val isToday = day.date.isEqual(today)
        val color = when {
          isToday -> R.color.vedelo_calendar_widget_today_text
          day.inMonth -> R.color.vedelo_calendar_widget_text
          else -> R.color.vedelo_calendar_widget_muted
        }
        cell.setTextViewText(R.id.vedelo_calendar_day_number, day.date.dayOfMonth.toString())
        palette.text(cell, R.id.vedelo_calendar_day_number, color)
        cell.setViewVisibility(R.id.vedelo_calendar_today, if (isToday) View.VISIBLE else View.GONE)
        if (isToday) palette.background(cell, R.id.vedelo_calendar_today, WidgetShape.TODAY)
        palette.count(cell, R.id.vedelo_calendar_work_count, day.workCount, R.color.vedelo_calendar_widget_work_text, WidgetShape.WORK)
        palette.count(cell, R.id.vedelo_calendar_task_count, day.taskCount, R.color.vedelo_calendar_widget_task_text, WidgetShape.TASK)
        cell.setContentDescription(R.id.vedelo_calendar_day, buildString {
          append(day.date.format(fullDate))
          if (isToday) append(", сегодня")
          if (day.workCount > 0) append(". $workLabel — ${day.workCount}")
          if (day.taskCount > 0) append(". $tasksLabel — ${day.taskCount}")
        })
        cell.setOnClickPendingIntent(R.id.vedelo_calendar_day, openDay(day.date))
        row.addView(R.id.vedelo_calendar_week, cell)
      }
      views.addView(R.id.vedelo_calendar_grid, row)
    }
    return views
  }

  fun agendaPageSize(heightDp: Int, showStatus: Boolean = false): Int {
    val controlsHeight = 16 + 48 + 48 + 48
    val statusHeight = if (showStatus) 22 else 0
    return ((heightDp - controlsHeight - statusHeight) / 48).coerceIn(1, 6)
  }

  fun renderAgenda(
    context: Context,
    dateTitle: String,
    rows: List<CalendarWidgetAgendaRow>,
    workLabel: String,
    message: String?,
    pageLabel: String?,
    theme: CalendarWidgetTheme,
    themeAction: PendingIntent,
    back: PendingIntent,
    openInApp: PendingIntent,
    previousPage: PendingIntent?,
    nextPage: PendingIntent?,
  ): RemoteViews {
    val palette = Palette(context, theme)
    val views = RemoteViews(context.packageName, R.layout.vedelo_calendar_widget_agenda)
    palette.decorateChrome(views, themeAction)
    views.setTextViewText(R.id.vedelo_calendar_agenda_date, dateTitle)
    palette.text(views, R.id.vedelo_calendar_agenda_date, R.color.vedelo_calendar_widget_text)
    views.setOnClickPendingIntent(R.id.vedelo_calendar_agenda_back, back)
    palette.tint(views, R.id.vedelo_calendar_agenda_back)
    views.setOnClickPendingIntent(R.id.vedelo_calendar_agenda_open, openInApp)
    palette.text(views, R.id.vedelo_calendar_agenda_open, R.color.vedelo_calendar_widget_work_text)
    palette.background(views, R.id.vedelo_calendar_agenda_open, WidgetShape.WORK)

    val hasEntries = rows.isNotEmpty()
    val note = message?.takeIf { it.isNotBlank() }
    views.setViewVisibility(R.id.vedelo_calendar_agenda_empty, if (hasEntries) View.GONE else View.VISIBLE)
    views.setTextViewText(R.id.vedelo_calendar_agenda_empty, note ?: context.getString(R.string.vedelo_calendar_widget_agenda_empty))
    palette.text(views, R.id.vedelo_calendar_agenda_empty, R.color.vedelo_calendar_widget_muted)
    views.setViewVisibility(R.id.vedelo_calendar_agenda_message, if (hasEntries && note != null) View.VISIBLE else View.GONE)
    views.setTextViewText(R.id.vedelo_calendar_agenda_message, note.orEmpty())
    palette.text(views, R.id.vedelo_calendar_agenda_message, R.color.vedelo_calendar_widget_muted)

    views.removeAllViews(R.id.vedelo_calendar_agenda_rows)
    val taskLabel = context.getString(R.string.vedelo_calendar_widget_task)
    for (entry in rows) {
      val row = RemoteViews(context.packageName, R.layout.vedelo_calendar_widget_agenda_row)
      val kind = if (entry.isTask) taskLabel else workLabel
      val showTime = entry.time.isNotBlank()
      val showKind = !entry.label.equals(kind, ignoreCase = true)
      row.setViewVisibility(R.id.vedelo_calendar_agenda_meta, if (showTime || showKind) View.VISIBLE else View.GONE)
      row.setViewVisibility(R.id.vedelo_calendar_agenda_time, if (showTime) View.VISIBLE else View.GONE)
      row.setViewVisibility(R.id.vedelo_calendar_agenda_kind, if (showKind) View.VISIBLE else View.GONE)
      row.setTextViewText(R.id.vedelo_calendar_agenda_time, entry.time)
      row.setTextViewText(R.id.vedelo_calendar_agenda_kind, kind)
      row.setTextViewText(R.id.vedelo_calendar_agenda_title, entry.label)
      row.setContentDescription(
        R.id.vedelo_calendar_agenda_entry,
        listOfNotNull(entry.time.takeIf { showTime }, kind.takeIf { showKind }, entry.label).joinToString(". "),
      )
      palette.text(row, R.id.vedelo_calendar_agenda_time, R.color.vedelo_calendar_widget_text)
      palette.text(row, R.id.vedelo_calendar_agenda_kind, if (entry.isTask) R.color.vedelo_calendar_widget_task_text else R.color.vedelo_calendar_widget_work_text)
      palette.text(row, R.id.vedelo_calendar_agenda_title, R.color.vedelo_calendar_widget_text)
      palette.rule(row, R.id.vedelo_calendar_agenda_separator)
      views.addView(R.id.vedelo_calendar_agenda_rows, row)
    }

    val showPages = previousPage != null || nextPage != null
    views.setViewVisibility(R.id.vedelo_calendar_agenda_pages, if (showPages) View.VISIBLE else View.GONE)
    views.setTextViewText(R.id.vedelo_calendar_agenda_page, pageLabel.orEmpty())
    palette.text(views, R.id.vedelo_calendar_agenda_page, R.color.vedelo_calendar_widget_muted)
    views.setViewVisibility(R.id.vedelo_calendar_agenda_previous, if (previousPage == null) View.INVISIBLE else View.VISIBLE)
    views.setViewVisibility(R.id.vedelo_calendar_agenda_next, if (nextPage == null) View.INVISIBLE else View.VISIBLE)
    if (previousPage != null) views.setOnClickPendingIntent(R.id.vedelo_calendar_agenda_previous, previousPage)
    if (nextPage != null) views.setOnClickPendingIntent(R.id.vedelo_calendar_agenda_next, nextPage)
    palette.tint(views, R.id.vedelo_calendar_agenda_previous)
    palette.tint(views, R.id.vedelo_calendar_agenda_next)
    return views
  }

  internal enum class WidgetShape(val system: Int, val light: Int, val dark: Int) {
    SURFACE(R.drawable.vedelo_calendar_widget_surface, R.drawable.vedelo_calendar_widget_surface_light, R.drawable.vedelo_calendar_widget_surface_dark),
    TODAY(R.drawable.vedelo_calendar_widget_today, R.drawable.vedelo_calendar_widget_today_light, R.drawable.vedelo_calendar_widget_today_dark),
    WORK(R.drawable.vedelo_calendar_widget_work_badge, R.drawable.vedelo_calendar_widget_work_badge_light, R.drawable.vedelo_calendar_widget_work_badge_dark),
    TASK(R.drawable.vedelo_calendar_widget_task_badge, R.drawable.vedelo_calendar_widget_task_badge_light, R.drawable.vedelo_calendar_widget_task_badge_dark),
  }

  internal class Palette(context: Context, private val theme: CalendarWidgetTheme) {
    private val themedContext = when (theme) {
      CalendarWidgetTheme.SYSTEM -> context
      CalendarWidgetTheme.LIGHT, CalendarWidgetTheme.DARK -> {
        val config = Configuration(context.resources.configuration)
        val night = if (theme == CalendarWidgetTheme.DARK) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        config.uiMode = (config.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
        context.createConfigurationContext(config)
      }
    }

    fun decorateChrome(views: RemoteViews, themeAction: PendingIntent) {
      background(views, android.R.id.background, WidgetShape.SURFACE)
      views.setImageViewResource(R.id.vedelo_calendar_theme, theme.icon)
      views.setContentDescription(R.id.vedelo_calendar_theme, themedContext.getString(
        R.string.vedelo_calendar_widget_theme_action,
        themedContext.getString(theme.label),
        themedContext.getString(theme.next().label),
      ))
      views.setOnClickPendingIntent(R.id.vedelo_calendar_theme, themeAction)
      tint(views, R.id.vedelo_calendar_theme)
    }

    fun text(views: RemoteViews, id: Int, color: Int) = applyColor(views, id, "setTextColor", color)
    fun tint(views: RemoteViews, id: Int, color: Int = R.color.vedelo_calendar_widget_text) = applyColor(views, id, "setColorFilter", color)
    fun rule(views: RemoteViews, id: Int) = applyColor(views, id, "setBackgroundColor", R.color.vedelo_calendar_widget_outline)

    fun background(views: RemoteViews, id: Int, shape: WidgetShape) {
      val drawable = when (theme) {
        CalendarWidgetTheme.SYSTEM -> shape.system
        CalendarWidgetTheme.LIGHT -> shape.light
        CalendarWidgetTheme.DARK -> shape.dark
      }
      views.setInt(id, "setBackgroundResource", drawable)
    }

    fun count(views: RemoteViews, id: Int, count: Int, color: Int, shape: WidgetShape) {
      views.setViewVisibility(id, if (count > 0) View.VISIBLE else View.INVISIBLE)
      if (count <= 0) return
      views.setTextViewText(id, if (count > 9) "9+" else count.toString())
      text(views, id, color)
      background(views, id, shape)
    }

    private fun applyColor(views: RemoteViews, id: Int, setter: String, color: Int) {
      if (theme == CalendarWidgetTheme.SYSTEM && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        views.setColor(id, setter, color)
      } else {
        views.setInt(id, setter, themedContext.getColor(color))
      }
    }
  }
}
