package ru.escalion.vedelo.device

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

internal object DeviceWidgets {
  private const val workName = "vedelo-widget"

  fun schedule(context: Context) {
    val request = PeriodicWorkRequestBuilder<WidgetWorker>(30, TimeUnit.MINUTES).build()
    WorkManager.getInstance(context).enqueueUniquePeriodicWork(workName, ExistingPeriodicWorkPolicy.KEEP, request)
  }

  fun cancelIfUnused(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    if (manager.idsFor(context, WorkSummaryWidget::class.java).isEmpty() &&
      manager.idsFor(context, CalendarWidget::class.java).isEmpty() &&
      manager.idsFor(context, UpcomingWidget::class.java).isEmpty()
    ) {
      WorkManager.getInstance(context).cancelUniqueWork(workName)
    }
  }

  fun updateAll(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    val summaryIds = manager.idsFor(context, WorkSummaryWidget::class.java)
    val calendarIds = manager.idsFor(context, CalendarWidget::class.java)
    val upcomingIds = manager.idsFor(context, UpcomingWidget::class.java)
    if (summaryIds.isEmpty() && calendarIds.isEmpty() && upcomingIds.isEmpty()) return

    ProjectionStore.withWidgetSnapshot(context) { snapshot ->
      if (summaryIds.isNotEmpty()) WorkSummaryWidget.update(context, manager, summaryIds, snapshot)
      if (calendarIds.isNotEmpty()) CalendarWidget.update(context, manager, calendarIds, snapshot)
      if (upcomingIds.isNotEmpty()) UpcomingWidget.update(context, manager, upcomingIds, snapshot)
    }
  }

  private fun AppWidgetManager.idsFor(context: Context, provider: Class<*>) =
    getAppWidgetIds(ComponentName(context, provider))
}

class WidgetWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    DeviceWidgets.updateAll(applicationContext)
    return Result.success()
  }
}
