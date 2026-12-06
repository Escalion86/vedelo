package ru.escalion.vedelo.device

import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

internal enum class CallerCardState { KNOWN, UNKNOWN, PHONEBOOK, AMBIGUOUS, STALE, UNAVAILABLE, PRIVATE }

internal data class CallerCardWork(
  val label: String,
  val title: String,
  val date: String,
  val description: String?,
  val badge: String?,
  val isPast: Boolean,
)

internal data class CallerCardContent(
  val title: String,
  val secondary: String?,
  val note: String?,
  val work: CallerCardWork?,
  val createLabel: String,
  val state: CallerCardState,
) {
  fun notificationText(): String {
    val workLines = work?.let {
      listOfNotNull(it.badge?.let { badge -> "$badge · ${it.title}" } ?: it.title, it.date, it.description)
    }.orEmpty()
    return (listOfNotNull(secondary) + workLines + listOfNotNull(note)).joinToString("\n")
  }

  companion object {
    val privateCall = CallerCardContent(
      title = "Телефонный вызов",
      secondary = null,
      note = "Разблокируйте устройство, чтобы открыть CRM",
      work = null,
      createLabel = "Создать мероприятие",
      state = CallerCardState.PRIVATE,
    )

    fun fromLookup(
      number: String,
      result: JSONObject,
      contactName: String?,
      reveal: Boolean,
      now: Long = System.currentTimeMillis(),
    ): CallerCardContent {
      val orders = result.optString("workItemMode") == "orders"
      val createLabel = if (orders) "Создать заказ" else "Создать мероприятие"
      if (!reveal) return privateCall.copy(createLabel = createLabel)
      val nameFromContacts = contactName?.trim()?.takeIf { it.isNotEmpty() }
      val state = when (result.optString("state")) {
        "known" -> CallerCardState.KNOWN
        "ambiguous" -> CallerCardState.AMBIGUOUS
        "unknown" -> if (nameFromContacts == null) CallerCardState.UNKNOWN else CallerCardState.PHONEBOOK
        "stale" -> CallerCardState.STALE
        else -> CallerCardState.UNAVAILABLE
      }
      val work = result.optJSONObject("event")?.takeIf { state == CallerCardState.KNOWN }?.let { event ->
        val start = event.optLong("start")
        val current = start <= now
        val past = result.optString("eventTiming") == "past"
        CallerCardWork(
          label = when {
            past && orders -> "Последний заказ"
            past -> "Последнее мероприятие"
            orders && current -> "Текущий заказ"
            orders -> "Ближайший заказ"
            current -> "Текущее мероприятие"
            else -> "Ближайшее мероприятие"
          },
          title = event.optString("title").trim().ifBlank { if (orders) "Заказ" else "Мероприятие" },
          date = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(start)),
          description = event.optString("description").trim().takeIf { it.isNotEmpty() },
          badge = when {
            past -> if (orders) "Дата прошла" else "Прошло"
            event.optString("status") == "draft" -> "Заявка"
            else -> null
          },
          isPast = past,
        )
      }
      val title = when (state) {
        CallerCardState.KNOWN -> result.optJSONObject("client")?.optString("name").orEmpty().trim().ifBlank { "Клиент" }
        CallerCardState.PHONEBOOK -> nameFromContacts.orEmpty()
        CallerCardState.UNKNOWN -> "Клиент не найден в CRM"
        CallerCardState.AMBIGUOUS -> "Несколько клиентов с этим номером"
        CallerCardState.STALE -> "Клиент не определён"
        CallerCardState.UNAVAILABLE -> "Данные CRM недоступны"
        CallerCardState.PRIVATE -> privateCall.title
      }
      val note = when {
        state == CallerCardState.PHONEBOOK -> "Номер сохранён в телефонной книге"
        state == CallerCardState.STALE -> "Локальная копия CRM устарела"
        result.optBoolean("stale") -> "Данные могут быть устаревшими"
        state == CallerCardState.KNOWN && work == null -> if (orders) "Нет текущих и ближайших заказов" else "Нет текущих и ближайших мероприятий"
        else -> null
      }
      return CallerCardContent(title, number, note, work, createLabel, state)
    }
  }
}
