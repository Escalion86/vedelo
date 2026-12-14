package ru.escalion.vedelo.device

import java.util.UUID

/** One explicit connection to a call. Never include the phone or script in a detach. */
internal class CallerCoachListener(
  private val generation: String,
  private val phone: String,
  steps: List<String>,
) {
  private val listenerId = UUID.randomUUID().toString()
  private val script = steps.joinToString("\n")

  fun read(id: String) = mapOf(
    "action" to "read", "generation" to generation, "listenerId" to listenerId,
    "id" to id, "phone" to phone, "script" to script,
  )

  fun detach() = mapOf("action" to "detach", "generation" to generation, "listenerId" to listenerId)

  companion object {
    // Reject hidden numbers, service codes, post-dial digits and extensions.
    fun phoneForCall(number: String): String? {
      val value = number.trim()
      if (!value.matches(Regex("[+]?[0-9 ().-]{7,32}"))) return null
      return CallerLookup.normalize(value).takeIf { it.length in 7..15 }
    }
  }
}
