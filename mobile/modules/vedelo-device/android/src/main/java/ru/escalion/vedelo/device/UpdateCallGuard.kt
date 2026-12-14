package ru.escalion.vedelo.device

import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.RequiresApi

// No phone-state permission or caller details. Cover the short gap between
// call screening and Android switching its audio mode to ringing or in-call.
internal object UpdateCallGuard {
  private const val screeningGraceMs = 5_000L
  @Volatile private var screenedUntil = 0L
  private val main by lazy { Handler(Looper.getMainLooper()) }
  private var onScreening: (() -> Unit)? = null

  fun screened() {
    screenedUntil = SystemClock.elapsedRealtime() + screeningGraceMs
    main.post { onScreening?.invoke() }
  }

  fun shouldDefer(mode: Int?, waitingForRingtone: Boolean, sdk: Int) = waitingForRingtone || when (mode) {
    AudioManager.MODE_RINGTONE, AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION -> true
    else -> (sdk >= 30 && mode == AudioManager.MODE_CALL_SCREENING) ||
      (sdk >= 33 && (mode == AudioManager.MODE_CALL_REDIRECT ||
        mode == AudioManager.MODE_COMMUNICATION_REDIRECT))
  }

  fun active(context: Context): Boolean {
    val mode = runCatching { context.getSystemService(AudioManager::class.java)?.mode }.getOrNull()
    return shouldDefer(mode, SystemClock.elapsedRealtime() < screenedUntil, Build.VERSION.SDK_INT)
  }

  // Called on the main thread only while a pending update needs this signal.
  fun observe(context: Context, notify: (Boolean) -> Unit): () -> Unit {
    var stopped = false
    var previous: Boolean? = null
    var polling = false
    val check = object : Runnable {
      override fun run() {
        if (stopped) return
        main.removeCallbacks(this)
        // Compute before reading the audio mode so expiry during that read
        // cannot leave the last "active" signal latched indefinitely.
        val remaining = screenedUntil - SystemClock.elapsedRealtime()
        val current = active(context)
        if (current != previous) {
          previous = current
          notify(current)
        }
        if (polling) main.postDelayed(this, 1_000L)
        else if (remaining > 0) main.postDelayed(this, remaining)
      }
    }
    val unregister = if (Build.VERSION.SDK_INT >= 31) {
      runCatching { observeMode(context, check) }.getOrNull()
    } else null
    polling = unregister == null
    val refresh = { check.run() }
    onScreening = refresh
    check.run()
    return {
      stopped = true
      if (onScreening === refresh) onScreening = null
      main.removeCallbacks(check)
      runCatching { unregister?.invoke() }
      Unit
    }
  }

  @RequiresApi(31)
  private fun observeMode(context: Context, check: Runnable): () -> Unit {
    val audio = requireNotNull(context.getSystemService(AudioManager::class.java))
    val listener = AudioManager.OnModeChangedListener { check.run() }
    audio.addOnModeChangedListener(context.mainExecutor, listener)
    return { audio.removeOnModeChangedListener(listener) }
  }
}
