package ru.escalion.vedelo.device

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import androidx.core.content.ContextCompat
import org.json.JSONObject
import kotlin.math.roundToInt

object CallerPresentation {
  private val handler = Handler(Looper.getMainLooper())
  private var view: CallerOverlayView? = null
  private const val notificationId = 48191
  private const val channelId = "vedelo-caller"
  private const val createWorkPath = "events/edit/new?initialStatus=draft"
  fun launchIntent(context: Context, path: String): Intent =
    (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()).apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse((if (context.packageName.endsWith(".dev")) "vedelo-dev" else "vedelo") + "://" + path)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
  fun pending(context: Context, path: String): PendingIntent = PendingIntent.getActivity(context, path.hashCode(),
    launchIntent(context, path), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  private fun phonebookName(context: Context, number: String): String? {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return null
    return try {
      context.contentResolver.query(Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number)),
        arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (_: Exception) { null }
  }
  fun dismiss(context: Context) {
    handler.post { dismissNow(context) }
  }
  fun show(context: Context, number: String, result: JSONObject, generation: String, coachSteps: List<String>? = null) {
    val contactName = if (result.optString("state") == "unknown") phonebookName(context, number) else null
    handler.post {
      if (ProjectionStore.generation(context) != generation) return@post
      val reveal = ProjectionStore.canShowDetails(context)
      val content = CallerCardContent.fromLookup(number, result, contactName, reveal)
      val clientId = result.optJSONObject("client")?.optString("id")
        ?.takeIf { content.state == CallerCardState.KNOWN && it.isNotBlank() }
        ?.let { Uri.encode(it) }
      val clientPath = clientId?.let { "clients/$it" }
      val newWorkPath = clientId?.let { "$createWorkPath&clientId=$it" } ?: createWorkPath
      dismissNow(context)
      if (Settings.canDrawOverlays(context) && ProjectionStore.preferences(context).getBoolean("overlayEnabled", false)) {
        try {
          showOverlay(context, content, clientPath, newWorkPath, generation, coachSteps, number)
          return@post
        } catch (_: Exception) { dismissOverlay(context) }
      }
      val title = if (reveal) content.title else "Ведело · телефонный вызов"
      val text = content.notificationText()
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(NotificationChannel(channelId, "Определитель звонков", NotificationManager.IMPORTANCE_HIGH))
      fun createAction(path: String) = Notification.Action.Builder(null, content.createLabel, pending(context, path)).build()
      val publicVersion = Notification.Builder(context, channelId).setSmallIcon(android.R.drawable.sym_call_incoming)
        .setContentTitle("Ведело · телефонный вызов").setContentText(CallerCardContent.privateCall.note)
        .setContentIntent(pending(context, createWorkPath)).addAction(createAction(createWorkPath)).build()
      val notification = Notification.Builder(context, channelId).setSmallIcon(android.R.drawable.sym_call_incoming)
        .setContentTitle(title).setContentText(text).setStyle(Notification.BigTextStyle().bigText(text))
        .setContentIntent(pending(context, clientPath ?: newWorkPath)).addAction(createAction(newWorkPath))
        .setAutoCancel(true).setTimeoutAfter(60_000)
        .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion).build()
      try { manager.notify(notificationId, notification) } catch (_: SecurityException) {}
    }
  }

  private fun showOverlay(
    context: Context, content: CallerCardContent, clientPath: String?, newWorkPath: String,
    generation: String, coachSteps: List<String>?, number: String,
  ) {
    val window = context.getSystemService(WindowManager::class.java)
    val metrics = context.resources.displayMetrics
    fun dp(value: Int) = (value * metrics.density).roundToInt()

    fun open(path: String, privatePath: String) {
      try {
        if (ProjectionStore.generation(context) == generation) {
          val destination = if (ProjectionStore.canShowDetails(context)) path else privatePath
          context.startActivity(launchIntent(context, destination))
        }
      } finally {
        dismissNow(context)
      }
    }
    val top = minOf(dp(80), metrics.heightPixels / 5)
    val phone = if (coachSteps != null) CallerCoachListener.phoneForCall(number) else null
    val coach = CallerCoachSession.create(
      steps = coachSteps,
      hasPhone = phone != null,
      canShow = { CallerCoachAccess.canShow(context, generation) },
      subscribe = { onTip ->
        val listener = CallerCoachListener(generation, requireNotNull(phone), requireNotNull(coachSteps))
        CallerCoachBridge.subscribe(context, generation, listener, onTip)
      },
      onRevoked = { dismissOverlay(context) },
    )
    // Leave room for the dialler's controls under a long script.
    val bottom = if (coach != null && metrics.heightPixels > metrics.widthPixels) dp(120) else dp(24)
    lateinit var layout: CallerOverlayView
    fun scheduleDismiss(coaching: Boolean) {
      handler.removeCallbacksAndMessages(layout)
      val timeout = when {
        coaching -> 30 * 60_000L
        coach != null -> 60_000L
        else -> 20_000L
      }
      handler.postDelayed({ if (view === layout) dismissOverlay(context) }, layout, timeout)
    }

    layout = CallerOverlayView(
      context, content,
      onOpenClient = clientPath?.let { { open(it, "app") } },
      onCreate = { open(newWorkPath, createWorkPath) },
      onClose = { dismissNow(context) },
      coach = coach,
      onModeChange = ::scheduleDismiss,
      maxHeight = (metrics.heightPixels - top - bottom).coerceAtLeast(1),
    )
    val params = WindowManager.LayoutParams(
      minOf(dp(344), (metrics.widthPixels - dp(24)).coerceAtLeast(1)),
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START; x = dp(12); y = top
      if (coach != null) flags = flags or WindowManager.LayoutParams.FLAG_SECURE
    }

    var startX = 0f
    var startY = 0f
    var originX = 0
    var originY = 0
    layout.dragHandle.setOnTouchListener { handle, motion ->
      when (motion.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          startX = motion.rawX
          startY = motion.rawY
          originX = params.x
          originY = params.y
        }
        MotionEvent.ACTION_MOVE -> {
          val deltaX = motion.rawX - startX
          val horizontal = if (layout.layoutDirection == View.LAYOUT_DIRECTION_RTL) -deltaX else deltaX
          params.x = (originX + horizontal).roundToInt().coerceIn(0, (metrics.widthPixels - params.width).coerceAtLeast(0))
          params.y = (originY + motion.rawY - startY).roundToInt().coerceIn(0, (metrics.heightPixels - layout.height).coerceAtLeast(0))
          window.updateViewLayout(layout, params)
        }
        MotionEvent.ACTION_UP -> handle.performClick()
      }
      true
    }
    // Keep the bottom controls reachable if the window grows after a drag.
    if (coach != null) layout.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
      val maxY = (metrics.heightPixels - layout.height).coerceAtLeast(0)
      if (view === layout && params.y > maxY) {
        params.y = maxY
        window.updateViewLayout(layout, params)
      }
    }
    window.addView(layout, params)
    view = layout
    scheduleDismiss(false)
    PrivacyReceiver.register(context)
  }

  private fun dismissNow(context: Context) {
    dismissOverlay(context)
    context.getSystemService(NotificationManager::class.java).cancel(notificationId)
  }

  private fun dismissOverlay(context: Context) {
    val layout = view ?: return
    view = null
    handler.removeCallbacksAndMessages(layout)
    layout.release()
    try { context.getSystemService(WindowManager::class.java).removeView(layout) } catch (_: Exception) {}
  }
}
