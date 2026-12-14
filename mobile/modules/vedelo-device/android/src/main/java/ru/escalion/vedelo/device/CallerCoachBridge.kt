package ru.escalion.vedelo.device

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.UUID

/** Only the authenticated app can read live tips. The overlay has no credentials. */
internal object CallerCoachBridge {
  @Volatile var poll: ((Map<String, String>) -> Unit)? = null
  @Volatile private var active: Subscription? = null

  // JS may resume with queued events after Android has removed the overlay.
  fun isCurrent(id: String) = active?.request == id

  fun subscribe(context: Context, generation: String, listener: CallerCoachListener, onTip: CallerCoachReceiver): () -> Unit {
    active?.stop()
    val subscription = Subscription(context.applicationContext, generation, listener, onTip)
    active = subscription
    subscription.start()
    return { subscription.stop() }
  }

  fun receive(id: String, state: String, tip: String, ttl: Int) {
    active?.receive(id, state, tip, ttl)
  }

  private class Subscription(
    val context: Context, val generation: String, val listener: CallerCoachListener, val notify: CallerCoachReceiver
  ) {
    private fun onTip(tip: String, status: String) = notify(tip, status, false)
    private val handler = Handler(Looper.getMainLooper())
    @Volatile var request: String? = null
      private set
    private var started = 0L
    private val next = Runnable { start() }
    private var waiting = ""
    private val expire = Runnable { if (allowed()) onTip("", waiting) }
    private val timeout = Runnable {
      request = null
      retry("Нет ответа от приложения. Откройте «Ведело» на телефоне.")
    }

    fun stop() {
      if (active !== this) return
      active = null
      request = null
      handler.removeCallbacksAndMessages(null)
      // When JS is unavailable, the server releases the listener on timeout.
      try { poll?.invoke(listener.detach()) } catch (_: RuntimeException) {}
    }

    private fun allowed(): Boolean {
      if (active !== this) return false
      if (CallerCoachAccess.canShow(context, generation)) return true
      stop()
      CallerPresentation.dismiss(context)
      return false
    }

    fun start() {
      if (!allowed()) return
      val send = poll ?: return retry("Откройте «Ведело» на телефоне для связи с ИИ.")
      val id = UUID.randomUUID().toString()
      request = id
      started = SystemClock.elapsedRealtime()
      handler.postDelayed(timeout, 10_000)
      try { send(listener.read(id)) } catch (_: RuntimeException) { timeout.run() }
    }

    private fun retry(message: String) {
      if (!allowed()) return
      handler.removeCallbacksAndMessages(null)
      onTip("", message)
      handler.postDelayed(next, 8_000)
    }

    fun receive(id: String, state: String, tip: String, ttl: Int) {
      if (request != id || !allowed()) return
      request = null
      handler.removeCallbacks(timeout)
      handler.removeCallbacks(expire)
      when (state) {
        "denied" -> return retry("Нет доступа к подсказкам ИИ. Проверьте аккаунт и тариф.")
        "offline" -> return retry("Нет связи с сервером. Повторяю подключение…")
        "ended" -> return notify("", "Звонок завершён. ИИ отключён.", true)
        "pbxOffline" -> onTip("", "Нет связи с АТС. Жду подключения…")
        "waiting" -> onTip("", "АТС не настроена. Можно включить передачу в разделе «Звонки» в веб-версии.")
        "pbxWaiting" -> onTip("", "Ищу звонок на АТС. Для подсказок нужен звонок через номер Novofon.")
        "busy" -> onTip("", "АТС занята. Повторяю подключение…")
        "transcribe" -> onTip("", "Не удалось распознать речь. Жду следующую реплику…")
        "advice" -> onTip("", "Не удалось получить подсказку. Жду следующую реплику…")
        "pbx", "active" -> {
          waiting = if (state == "pbx") "АТС подключена. Слушаю разговор…" else "Жду подсказку из веб-версии…"
          val remaining = ttl.coerceIn(0, 30_000) - (SystemClock.elapsedRealtime() - started)
          if (remaining > 0 && tip.isNotBlank()) {
            onTip(tip.take(400), if (state == "pbx") "ИИ · АТС" else "ИИ · Веб")
            handler.postDelayed(expire, remaining)
          } else expire.run()
        }
        else -> return retry("Обновите сервер «Ведело» для передачи подсказок.")
      }
      handler.postDelayed(next, if (state == "waiting") 5_000 else 2_500)
    }
  }
}
