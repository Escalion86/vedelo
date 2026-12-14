package ru.escalion.vedelo.device

import org.junit.Assert.*
import org.junit.Test

class CallerCoachSessionTest {
  private var allowed = true
  private var revoked = 0
  private var stops = 0
  private val callbacks = mutableListOf<CallerCoachReceiver>()
  private val tips = mutableListOf<String>()
  private val receive: (String, String) -> Unit = { tip, _ -> tips.add(tip) }

  private fun create(steps: List<String>? = listOf("Цель", "Условия", "Итоги"), hasPhone: Boolean = true) =
    CallerCoachSession.create(
      steps = steps,
      hasPhone = hasPhone,
      canShow = { allowed },
      subscribe = { callback ->
        callbacks.add(callback)
        val stop: () -> Unit = { stops++ }
        stop
      },
      onRevoked = { revoked++ },
    )

  @Test fun noEntryForMissingScriptOrLockedDevice() {
    assertNull(create(null))
    assertNull(create(emptyList()))
    allowed = false
    assertNull(create())
    assertTrue(callbacks.isEmpty())
  }

  @Test fun missingPhoneDoesNotSubscribeOrHideLocalSteps() {
    val session = create(hasPhone = false)!!
    assertTrue(session.open())
    session.connect(receive)
    assertFalse(session.isSubscribed)
    assertTrue(callbacks.isEmpty())
    session.move(true)
    assertEquals("Условия", session.step)
  }

  @Test fun listenerMatchesANumberAndNeverSendsItOnDetach() {
    val phone = CallerCoachListener.phoneForCall("8 (900) 000-00-00")!!
    assertEquals("79000000000", phone)
    assertEquals(phone, CallerCoachListener.phoneForCall("+7 900 000 00 00"))
    for (number in listOf("", "unknown", "*100#", "112", "79000000000;123", "79000000000,34")) {
      assertNull(CallerCoachListener.phoneForCall(number))
    }
    val steps = listOf("Уточните дату", "Согласуйте время")
    val listener = CallerCoachListener("session", phone, steps)
    val poll = listener.read("poll-a")
    assertEquals("Уточните дату\nСогласуйте время", poll["script"])
    assertEquals(phone, poll["phone"])
    assertEquals(poll["listenerId"], listener.read("poll-b")["listenerId"])
    assertNotEquals(poll["listenerId"], CallerCoachListener("session", phone, steps).read("poll-c")["listenerId"])
    assertEquals(mapOf("generation" to "session", "action" to "detach", "listenerId" to poll["listenerId"]), listener.detach())
  }

  @Test fun scriptIsOfflineAndRetainsPositionWhileViewingCaller() {
    val session = create()!!
    assertTrue(session.open())
    assertTrue(session.hasNavigation)
    session.move(false)
    assertTrue(session.atStart)
    session.move(true)
    assertEquals("Шаг 2 из 3", session.progress)
    session.close()
    session.move(true)
    assertTrue(session.open())
    assertEquals("Условия", session.step)
    session.move(true)
    assertTrue(session.atEnd)
    session.move(true)
    assertEquals("Цель", session.step)
    assertTrue(callbacks.isEmpty())
    assertFalse(create(listOf("Один вопрос"))!!.hasNavigation)
  }

  @Test fun subscribesOnlyOnDemandAndRejectsLateTipsFromPreviousSubscription() {
    val session = create()!!
    session.connect(receive)
    assertTrue(callbacks.isEmpty())
    session.open()
    session.connect(receive)
    session.connect(receive)
    assertEquals(1, callbacks.size)
    callbacks[0]("Первый", "", false)
    session.disconnect()
    assertFalse(session.isSubscribed)
    session.move(true)
    assertEquals("Условия", session.step)
    session.connect(receive)
    callbacks[0]("Устарел", "", false)
    callbacks[1]("Второй", "", false)
    session.close()
    session.close()
    callbacks[1]("После закрытия", "", false)
    assertEquals(listOf("Первый", "Второй"), tips)
    assertEquals(2, stops)
    assertTrue(session.open())
    assertFalse(session.isSubscribed)
  }

  @Test fun endOfCallReleasesListenerUntilNewExplicitConnection() {
    val session = create()!!
    session.open()
    session.connect(receive)
    callbacks.single()("", "Звонок завершён", true)
    callbacks.single()("Другая линия", "", false)
    assertFalse(session.isSubscribed)
    assertEquals(1, stops)
    assertEquals(listOf(""), tips)
    session.connect(receive)
    assertTrue(session.isSubscribed)
    assertEquals(2, callbacks.size)
  }

  @Test fun rechecksAccessOnOpeningNavigationAndDelivery() {
    val entry = create()!!
    val local = create()!!
    val live = create()!!
    local.open()
    live.open()
    live.connect(receive)
    allowed = false
    assertFalse(entry.open())
    local.move(true)
    callbacks.single()("Чужая подсказка", "", false)
    assertEquals(3, revoked)
    assertEquals(1, stops)
    assertEquals("Цель", local.step)
    assertTrue(tips.isEmpty())
  }
}
