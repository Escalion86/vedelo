package ru.escalion.vedelo.device

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CallerCardContentTest {
  private val number = "+79000000001"
  private val now = 1_000_000_000L

  private fun found() = JSONObject("""{
    "state":"known",
    "client":{"id":"a","name":"Анна Смирнова"},
    "event":{"title":"Съёмка семейного праздника","start":1100000000,"status":"draft","description":"Съёмка и обработка фотографий"}
  }""")

  @Test fun foundClientHasSeparateUpcomingDraftWithDescription() {
    val card = CallerCardContent.fromLookup(number, found(), null, reveal = true, now = now)
    assertEquals("Анна Смирнова", card.title)
    assertEquals(number, card.secondary)
    assertEquals("Создать мероприятие", card.createLabel)
    val work = requireNotNull(card.work)
    assertEquals("Ближайшее мероприятие", work.label)
    assertEquals("Съёмка семейного праздника", work.title)
    assertTrue(work.date.isNotBlank())
    assertEquals("Заявка", work.badge)
    assertFalse(work.isPast)
    assertEquals("Съёмка и обработка фотографий", work.description)
  }

  @Test fun currentOrdersAndAbsentWorkUseConfiguredTerminology() {
    val result = found().put("workItemMode", "orders")
    result.getJSONObject("event").put("start", now).put("status", "active")
    val work = requireNotNull(CallerCardContent.fromLookup(number, result, null, reveal = true, now = now).work)
    assertEquals("Текущий заказ", work.label)
    assertNull(work.badge)
    result.remove("event")
    val card = CallerCardContent.fromLookup(number, result, null, reveal = true)
    assertNull(card.work)
    assertEquals("Нет текущих и ближайших заказов", card.note)
  }

  @Test fun noMatchAndPhonebookMatchOfferCreationWithTheConfiguredTerminology() {
    val unknown = JSONObject().put("state", "unknown").put("workItemMode", "orders")
    val card = CallerCardContent.fromLookup(number, unknown, null, reveal = true)
    assertEquals("Клиент не найден в CRM", card.title)
    assertEquals(number, card.secondary)
    assertEquals("Создать заказ", card.createLabel)
    assertNull(card.work)
    val phonebook = CallerCardContent.fromLookup(number, unknown, "Анна", reveal = true)
    assertEquals("Анна", phonebook.title)
    assertEquals("Номер сохранён в телефонной книге", phonebook.note)
    assertEquals(card.createLabel, phonebook.createLabel)
  }

  @Test fun pastWorkIsClearlyDistinguishedInTheCardAndNotification() {
    val result = found().put("eventTiming", "past")
    result.getJSONObject("event").put("start", now - 10).put("status", "closed")
    val card = CallerCardContent.fromLookup(number, result, null, reveal = true, now = now)
    val work = requireNotNull(card.work)
    assertEquals("Последнее мероприятие", work.label)
    assertEquals("Прошло", work.badge)
    assertTrue(work.isPast)
    assertTrue(card.notificationText().contains("Прошло · Съёмка семейного праздника"))

    val order = CallerCardContent.fromLookup(number, result.put("workItemMode", "orders"), null, reveal = true, now = now)
    assertEquals("Последний заказ", order.work?.label)
    assertEquals("Дата прошла", order.work?.badge)
  }

  @Test fun privateCallHidesTheIdentityNumberAndWorkEvenWhenFound() {
    val card = CallerCardContent.fromLookup(number, found().put("stale", true).put("workItemMode", "orders"), "Анна", reveal = false)
    assertEquals(CallerCardState.PRIVATE, card.state)
    assertEquals("Телефонный вызов", card.title)
    assertNull(card.secondary)
    assertNull(card.work)
    assertEquals("Создать заказ", card.createLabel)
    assertEquals("Разблокируйте устройство, чтобы открыть CRM", card.notificationText())
  }
}
