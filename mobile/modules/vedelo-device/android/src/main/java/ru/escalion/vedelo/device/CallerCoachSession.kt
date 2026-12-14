package ru.escalion.vedelo.device

internal typealias CallerCoachReceiver = (tip: String, status: String, ended: Boolean) -> Unit

/** One call, including returning to the caller card and opening the same script again. */
internal class CallerCoachSession private constructor(
  private val steps: List<String>,
  val hasPhone: Boolean,
  private val canShow: () -> Boolean,
  private val subscribe: (CallerCoachReceiver) -> (() -> Unit),
  private val onRevoked: () -> Unit,
) {
  private var subscription: Any? = null
  private var unsubscribe: (() -> Unit)? = null
  private var isOpen = false
  val isSubscribed get() = subscription != null
  private var index = 0
  val step get() = steps[index]
  val progress get() = "Шаг ${index + 1} из ${steps.size}"
  val hasNavigation get() = steps.size > 1
  val atStart get() = index == 0
  val atEnd get() = index == steps.lastIndex

  fun open(): Boolean {
    if (isOpen || !checkAccess()) return false
    isOpen = true
    return true
  }

  fun connect(onTip: (String, String) -> Unit) {
    if (!isOpen || !hasPhone || isSubscribed || !checkAccess()) return
    // A delayed reply from an earlier opening must not appear in the new panel.
    val current = Any()
    subscription = current
    val stop = subscribe { tip, status, ended ->
      if (subscription === current && checkAccess()) {
        if (ended) disconnect()
        onTip(tip, status)
      }
    }
    // subscribe may deliver an immediate status and close the overlay synchronously.
    if (subscription === current) unsubscribe = stop else stop()
  }

  fun move(forward: Boolean) {
    if (!isOpen || !checkAccess()) return
    index = if (forward) (index + 1) % steps.size else (index - 1).coerceAtLeast(0)
  }

  fun disconnect() {
    subscription = null
    val stop = unsubscribe
    unsubscribe = null
    stop?.invoke()
  }

  fun close() {
    isOpen = false
    disconnect()
  }

  private fun checkAccess(): Boolean {
    if (canShow()) return true
    close()
    onRevoked()
    return false
  }

  companion object {
    fun create(
      steps: List<String>?,
      hasPhone: Boolean,
      canShow: () -> Boolean,
      subscribe: (CallerCoachReceiver) -> (() -> Unit),
      onRevoked: () -> Unit,
    ): CallerCoachSession? {
      if (steps.isNullOrEmpty() || !canShow()) return null
      return CallerCoachSession(steps, hasPhone, canShow, subscribe, onRevoked)
    }
  }
}
