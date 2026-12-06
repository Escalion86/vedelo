package ru.escalion.vedelo.device

import android.app.PendingIntent
import android.content.Context
import android.view.View
import android.widget.RemoteViews

internal object UpcomingWidgetView {
  const val DEFAULT_HEIGHT_DP = 208
  private const val chromeHeightDp = 112 // Two 48dp controls and 16dp vertical padding.
  private const val rowHeightDp = 48

  fun rowCapacity(heightDp: Int): Int = ((heightDp - chromeHeightDp) / rowHeightDp).coerceIn(1, 6)

  fun render(
    context: Context,
    title: String,
    rows: List<UpcomingWidgetRow>,
    message: String?,
    theme: CalendarWidgetTheme,
    themeAction: PendingIntent,
    openAll: PendingIntent,
    openRow: (UpcomingWidgetRow) -> PendingIntent?,
  ): RemoteViews {
    val palette = CalendarWidgetView.Palette(context, theme)
    val views = RemoteViews(context.packageName, R.layout.vedelo_upcoming_widget)
    palette.decorateChrome(views, themeAction)
    views.setTextViewText(R.id.vedelo_upcoming_title, title)
    palette.text(views, R.id.vedelo_upcoming_title, R.color.vedelo_calendar_widget_text)
    views.setOnClickPendingIntent(R.id.vedelo_upcoming_open_all, openAll)
    palette.background(views, R.id.vedelo_upcoming_open_all, CalendarWidgetView.WidgetShape.WORK)
    palette.text(views, R.id.vedelo_upcoming_open_all, R.color.vedelo_calendar_widget_work_text)
    views.setViewVisibility(R.id.vedelo_upcoming_empty, if (rows.isEmpty()) View.VISIBLE else View.GONE)
    views.setTextViewText(R.id.vedelo_upcoming_empty, message ?: context.getString(R.string.vedelo_upcoming_widget_empty))
    palette.text(views, R.id.vedelo_upcoming_empty, R.color.vedelo_calendar_widget_muted)
    views.removeAllViews(R.id.vedelo_upcoming_rows)

    for (entry in rows) {
      val row = RemoteViews(context.packageName, R.layout.vedelo_upcoming_widget_row)
      val status = context.getString(if (entry.isDraft) R.string.vedelo_upcoming_widget_draft else R.string.vedelo_upcoming_widget_confirmed)
      row.setTextViewText(R.id.vedelo_upcoming_row_date, entry.date)
      row.setTextViewText(R.id.vedelo_upcoming_row_time, entry.time)
      row.setViewVisibility(R.id.vedelo_upcoming_row_time, if (entry.time.isBlank()) View.GONE else View.VISIBLE)
      row.setTextViewText(R.id.vedelo_upcoming_row_label, entry.label)
      row.setTextViewText(R.id.vedelo_upcoming_row_status, status)
      palette.rule(row, R.id.vedelo_upcoming_row_separator)
      palette.text(row, R.id.vedelo_upcoming_row_date, R.color.vedelo_calendar_widget_text)
      palette.text(row, R.id.vedelo_upcoming_row_time, R.color.vedelo_calendar_widget_muted)
      palette.text(row, R.id.vedelo_upcoming_row_label, R.color.vedelo_calendar_widget_text)
      palette.text(row, R.id.vedelo_upcoming_row_status,
        if (entry.isDraft) R.color.vedelo_calendar_widget_work_text else R.color.vedelo_calendar_widget_muted)
      row.setContentDescription(
        R.id.vedelo_upcoming_row,
        listOfNotNull(entry.date, entry.time.takeIf { it.isNotBlank() }, entry.label, status).joinToString(", "),
      )
      openRow(entry)?.let { row.setOnClickPendingIntent(R.id.vedelo_upcoming_row, it) }
      views.addView(R.id.vedelo_upcoming_rows, row)
    }
    return views
  }
}
