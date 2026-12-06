package ru.escalion.vedelo.device

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Bundle
import org.json.JSONObject
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

class CalendarWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    refresh(context, manager, ids)
    DeviceWidgets.schedule(context)
  }

  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
    refresh(context, manager, intArrayOf(id))
  }

  override fun onEnabled(context: Context) { DeviceWidgets.schedule(context) }
  override fun onDisabled(context: Context) { DeviceWidgets.cancelIfUnused(context) }

  override fun onDeleted(context: Context, ids: IntArray) {
    val editor = preferences(context).edit()
    ids.forEach { editor.removeState(it) }
    editor.apply()
  }

  override fun onRestored(context: Context, oldWidgetIds: IntArray, newWidgetIds: IntArray) {
    val prefs = preferences(context)
    val current = YearMonth.now()
    val restored = oldWidgetIds.zip(newWidgetIds).map { (oldId, newId) ->
      newId to widgetState(prefs, oldId, current)
    }
    val editor = prefs.edit()
    oldWidgetIds.forEach { editor.removeState(it) }
    restored.forEach { (id, state) -> editor.putState(id, state, current) }
    editor.apply()

    val manager = AppWidgetManager.getInstance(context)
    restored.forEach { (id) ->
      manager.updateAppWidgetOptions(id, Bundle().apply {
        putBoolean(AppWidgetManager.OPTION_APPWIDGET_RESTORE_COMPLETED, true)
      })
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      CONTROL -> handleControl(context, intent)
      LEGACY_CHANGE_MONTH -> refreshLegacy(context, intent)
      Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> DeviceWidgets.updateAll(context)
      else -> super.onReceive(context, intent)
    }
  }

  private fun refreshLegacy(context: Context, intent: Intent) {
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val manager = AppWidgetManager.getInstance(context)
    if (isCalendarWidget(context, manager, id)) refresh(context, manager, intArrayOf(id))
  }

  companion object {
    private const val CONTROL = "ru.escalion.vedelo.device.CALENDAR_CONTROL"
    private const val LEGACY_CHANGE_MONTH = "ru.escalion.vedelo.device.CALENDAR_CHANGE_MONTH"
    private const val DEFAULT_HEIGHT_DP = 304
    private val russian = Locale.forLanguageTag("ru-RU")
    private val agendaDateFormat = DateTimeFormatter.ofPattern("d MMMM, EEEE", russian)

    private data class State(
      val month: YearMonth,
      val theme: CalendarWidgetTheme,
      val selectedDay: LocalDate?,
      val page: Int,
    ) {
      // A tap from a previous render must not act on a newly selected month or day.
      val revision get() = "$month:${theme.name}:${selectedDay ?: "-"}:$page"
    }

    private data class AgendaPage(val agenda: CalendarWidgetAgenda?, val size: Int, val count: Int)

    private fun preferences(context: Context) = context.getSharedPreferences("vedelo_calendar_widget", Context.MODE_PRIVATE)

    private fun widgetState(prefs: SharedPreferences, id: Int, current: YearMonth): State {
      val month = prefs.getString("month_$id", null)?.let {
        runCatching { YearMonth.parse(it) }.getOrNull()?.takeIf { parsed -> parsed.year in 1..9999 }
      } ?: current
      val theme = CalendarWidgetTheme.values().firstOrNull { it.name == prefs.getString("theme_$id", null) }
        ?: CalendarWidgetTheme.SYSTEM
      val day = parseDay(prefs.getString("day_$id", null))
      return State(month, theme, day, if (day == null) 0 else prefs.getInt("page_$id", 0).coerceAtLeast(0))
    }

    private fun SharedPreferences.Editor.removeState(id: Int) {
      remove("month_$id").remove("theme_$id").remove("day_$id").remove("page_$id")
    }

    private fun SharedPreferences.Editor.putState(id: Int, state: State, current: YearMonth) {
      if (state.month == current) remove("month_$id") else putString("month_$id", state.month.toString())
      if (state.theme == CalendarWidgetTheme.SYSTEM) remove("theme_$id") else putString("theme_$id", state.theme.name)
      if (state.selectedDay == null) {
        remove("day_$id").remove("page_$id")
      } else {
        putString("day_$id", state.selectedDay.toString()).putInt("page_$id", state.page)
      }
    }

    private fun parseDay(value: String?): LocalDate? = value?.let {
      runCatching { LocalDate.parse(it) }.getOrNull()?.takeIf { day -> day.year in 1..9999 }
    }

    private fun isCalendarWidget(context: Context, manager: AppWidgetManager, id: Int) =
      id in manager.getAppWidgetIds(ComponentName(context, CalendarWidget::class.java))

    private fun action(context: Context, id: Int, state: State, command: String, argument: String = "-"): PendingIntent {
      val intent = Intent(context, CalendarWidget::class.java).apply {
        action = CONTROL
        data = Uri.Builder().scheme("vedelo-widget").authority("calendar")
          .appendPath(id.toString()).appendPath(command).appendPath(state.revision).appendPath(argument).build()
      }
      return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }

    private fun handleControl(context: Context, intent: Intent) {
      val uri = intent.data ?: return
      val segments = uri.pathSegments
      if (uri.scheme != "vedelo-widget" || uri.authority != "calendar" || segments.size != 4) return
      val id = segments[0].toIntOrNull() ?: return
      val manager = AppWidgetManager.getInstance(context)
      if (!isCalendarWidget(context, manager, id)) return

      // Serialize state changes and RemoteViews writes with projection changes.
      ProjectionStore.withWidgetSnapshot(context) { snapshot ->
        val current = YearMonth.now()
        val prefs = preferences(context)
        val stored = widgetState(prefs, id, current)
        val page = stored.selectedDay?.let { agendaPage(context, manager, id, it, snapshot) }
        val state = if (page == null) stored else stored.copy(page = minOf(stored.page, page.count - 1))
        if (segments[2] != state.revision) return@withWidgetSnapshot
        val argument = segments[3]
        val changed = when (segments[1]) {
          "theme" -> if (argument == "-") state.copy(theme = state.theme.next()) else null
          "back" -> if (argument == "-" && state.selectedDay != null) state.copy(selectedDay = null, page = 0) else null
          "month" -> {
            val month = if (state.selectedDay == null) delta(argument)?.let { state.month.plusMonths(it.toLong()) } else null
            month?.takeIf { it.year in 1..9999 }?.let { state.copy(month = it) }
          }
          "day" -> {
            val day = parseDay(argument)
            if (day != null && state.selectedDay == null && CalendarWidgetData.build(state.month, null).any { it.date == day }) {
              state.copy(selectedDay = day, page = 0)
            } else null
          }
          "page" -> {
            val next = delta(argument)?.let { state.page + it }
            if (page != null && next != null && next in 0 until page.count) state.copy(page = next) else null
          }
          else -> null
        } ?: return@withWidgetSnapshot
        prefs.edit().apply { putState(id, changed, current) }.apply()
        update(context, manager, intArrayOf(id), snapshot)
      }
    }

    private fun delta(value: String) = when (value) { "-1" -> -1; "1" -> 1; else -> null }

    private fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray) {
      ProjectionStore.withWidgetSnapshot(context) { update(context, manager, ids, it) }
    }

    private fun agendaPage(context: Context, manager: AppWidgetManager, id: Int, day: LocalDate, snapshot: JSONObject?): AgendaPage {
      val workLabel = if (snapshot?.optString("workItemMode") == "orders") "Заказ" else "Мероприятие"
      val agenda = CalendarWidgetData.agenda(day, snapshot, ProjectionStore.canShowCalendarWidgetTitles(context), workLabel)
      val height = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, DEFAULT_HEIGHT_DP)
      val size = CalendarWidgetView.agendaPageSize(if (height > 0) height else DEFAULT_HEIGHT_DP,
        agenda != null && agenda.total > agenda.rows.size)
      val count = maxOf(1, ((agenda?.rows?.size ?: 0) + size - 1) / size)
      return AgendaPage(agenda, size, count)
    }

    internal fun update(context: Context, manager: AppWidgetManager, ids: IntArray, snapshot: JSONObject?) {
      if (ids.isNotEmpty()) PrivacyReceiver.register(context)
      val today = LocalDate.now()
      val current = YearMonth.from(today)
      val orders = snapshot?.optString("workItemMode") == "orders"
      val prefs = preferences(context)
      val syncMessage = context.getString(R.string.vedelo_calendar_widget_agenda_sync)
      for (id in ids) {
        val stored = widgetState(prefs, id, current)
        val day = stored.selectedDay
        val views = if (day == null) {
          val month = stored.month
          val name = month.month.getDisplayName(TextStyle.FULL_STANDALONE, russian).replaceFirstChar { it.titlecase(russian) }
          CalendarWidgetView.render(
            context, "$name ${month.year}", CalendarWidgetData.build(month, snapshot), today,
            workLabel = if (orders) "Заказы" else "Мероприятия",
            status = if (snapshot?.optJSONObject("calendarDays") == null) syncMessage else null,
            theme = stored.theme,
            themeAction = action(context, id, stored, "theme"),
            previous = action(context, id, stored, "month", "-1"),
            next = action(context, id, stored, "month", "1"),
            openDay = { action(context, id, stored, "day", it.toString()) },
          )
        } else {
          val page = agendaPage(context, manager, id, day, snapshot)
          val state = stored.copy(page = minOf(stored.page, page.count - 1))
          if (state != stored) prefs.edit().apply { putState(id, state, current) }.apply()
          val agenda = page.agenda
          val lastPage = state.page == page.count - 1
          val message = when {
            agenda == null -> syncMessage
            agenda.total == 0L -> context.getString(R.string.vedelo_calendar_widget_agenda_empty)
            lastPage && agenda.total > agenda.rows.size -> context.getString(R.string.vedelo_calendar_widget_agenda_more)
            else -> null
          }
          CalendarWidgetView.renderAgenda(
            context,
            dateTitle = day.format(agendaDateFormat),
            rows = agenda?.rows.orEmpty().drop(state.page * page.size).take(page.size),
            workLabel = if (orders) "Заказ" else "Мероприятие",
            message = message,
            pageLabel = if (page.count > 1) context.getString(R.string.vedelo_calendar_widget_agenda_page, state.page + 1, page.count) else null,
            theme = state.theme,
            themeAction = action(context, id, state, "theme"),
            back = action(context, id, state, "back"),
            openInApp = CallerPresentation.pending(context, "events?calendarDate=$day"),
            previousPage = if (state.page > 0) action(context, id, state, "page", "-1") else null,
            nextPage = if (!lastPage) action(context, id, state, "page", "1") else null,
          )
        }
        manager.updateAppWidget(id, views)
      }
    }
  }
}
