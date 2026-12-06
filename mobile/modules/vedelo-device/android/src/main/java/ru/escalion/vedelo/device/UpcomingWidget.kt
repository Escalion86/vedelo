package ru.escalion.vedelo.device

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

class UpcomingWidget : AppWidgetProvider() {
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
    ids.forEach { editor.remove(themeKey(it)) }
    editor.apply()
  }

  override fun onRestored(context: Context, oldWidgetIds: IntArray, newWidgetIds: IntArray) {
    val prefs = preferences(context)
    val themes = oldWidgetIds.map { theme(context, it) }
    val editor = prefs.edit()
    oldWidgetIds.forEach { editor.remove(themeKey(it)) }
    newWidgetIds.zip(themes).forEach { (id, value) -> editor.putString(themeKey(id), value.name) }
    editor.apply()
    val manager = AppWidgetManager.getInstance(context)
    newWidgetIds.forEach { id ->
      manager.updateAppWidgetOptions(id, Bundle().apply {
        putBoolean(AppWidgetManager.OPTION_APPWIDGET_RESTORE_COMPLETED, true)
      })
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != changeTheme) {
      super.onReceive(context, intent)
      return
    }
    val uri = intent.data ?: return
    val segments = uri.pathSegments
    if (uri.scheme != "vedelo-widget" || uri.authority != "upcoming" || segments.size != 2) return
    val id = segments[0].toIntOrNull() ?: return
    val manager = AppWidgetManager.getInstance(context)
    if (id !in manager.getAppWidgetIds(ComponentName(context, UpcomingWidget::class.java))) return
    ProjectionStore.withWidgetSnapshot(context) { snapshot ->
      val current = theme(context, id)
      if (segments[1] != current.name) return@withWidgetSnapshot
      preferences(context).edit().putString(themeKey(id), current.next().name).apply()
      update(context, manager, intArrayOf(id), snapshot)
    }
  }

  companion object {
    private const val changeTheme = "ru.escalion.vedelo.device.UPCOMING_WIDGET_CHANGE_THEME"
    private fun preferences(context: Context) = context.getSharedPreferences("vedelo_upcoming_widget", Context.MODE_PRIVATE)
    private fun themeKey(id: Int) = "theme_$id"
    private fun theme(context: Context, id: Int): CalendarWidgetTheme {
      val value = preferences(context).getString(themeKey(id), null)
      return CalendarWidgetTheme.values().firstOrNull { it.name == value } ?: CalendarWidgetTheme.SYSTEM
    }

    private fun themeAction(context: Context, id: Int, theme: CalendarWidgetTheme): PendingIntent {
      val intent = Intent(context, UpcomingWidget::class.java).apply {
        action = changeTheme
        data = Uri.Builder().scheme("vedelo-widget").authority("upcoming")
          .appendPath(id.toString()).appendPath(theme.name).build()
      }
      return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }

    private fun refresh(context: Context, manager: AppWidgetManager, ids: IntArray) {
      ProjectionStore.withWidgetSnapshot(context) { update(context, manager, ids, it) }
    }

    internal fun update(context: Context, manager: AppWidgetManager, ids: IntArray, snapshot: JSONObject?) {
      if (ids.isEmpty()) return
      PrivacyReceiver.register(context)
      val orders = snapshot?.optString("workItemMode") == "orders"
      val title = context.getString(if (orders) R.string.vedelo_upcoming_widget_orders else R.string.vedelo_upcoming_widget_events)
      val rows = UpcomingWidgetData.build(
        snapshot, Instant.now(), ZoneId.systemDefault(), ProjectionStore.canShowUpcomingWidgetTitles(context),
        context.getString(if (orders) R.string.vedelo_upcoming_widget_order else R.string.vedelo_upcoming_widget_event),
      )
      val message = when {
        snapshot == null -> context.getString(R.string.vedelo_upcoming_widget_sync)
        rows.isEmpty() -> context.getString(R.string.vedelo_upcoming_widget_empty)
        else -> null
      }
      val openAll = CallerPresentation.pending(context, "events?scope=upcoming")
      for (id in ids) {
        val height = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
          .takeIf { it > 0 } ?: UpcomingWidgetView.DEFAULT_HEIGHT_DP
        val theme = theme(context, id)
        val views = UpcomingWidgetView.render(
          context, title, rows.take(UpcomingWidgetView.rowCapacity(height)), message, theme,
          themeAction(context, id, theme), openAll,
          openRow = { CallerPresentation.pending(context, "events/${Uri.encode(it.id)}") },
        )
        manager.updateAppWidget(id, views)
      }
    }
  }
}
