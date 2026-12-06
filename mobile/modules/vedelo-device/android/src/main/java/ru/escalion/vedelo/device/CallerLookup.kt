package ru.escalion.vedelo.device

import org.json.JSONArray
import org.json.JSONObject

object CallerLookup {
  fun normalize(value: String): String {
    val digits = value.filter { it.isDigit() }
    return when { digits.length == 11 && digits.startsWith("8") -> "7" + digits.drop(1)
      digits.length == 10 -> "7$digits"; else -> digits }
  }
  fun objects(array: JSONArray?): List<JSONObject> = (0 until (array?.length() ?: 0)).mapNotNull { array?.optJSONObject(it) }

  private fun JSONObject.start() = optLong("start")
  private fun JSONObject.end() = optLong("end", start())

  private fun JSONObject.belongsTo(clientId: String): Boolean {
    val ids = optJSONArray("clientIds") ?: return optString("clientId") == clientId
    return (0 until ids.length()).any { ids.optString(it) == clientId }
  }

  fun find(snapshot: JSONObject?, number: String, now: Long = System.currentTimeMillis()): JSONObject {
    if (snapshot == null) return JSONObject().put("state", "unavailable")
    val fresh = snapshot.optLong("syncedAt", 0) > now - 24 * 60 * 60 * 1000
    val normalized = normalize(number)
    val matches = objects(snapshot.optJSONArray("clients")).filter { client ->
      val phones = client.optJSONArray("phones") ?: JSONArray()
      normalized.isNotBlank() && (0 until phones.length()).any { normalize(phones.optString(it)) == normalized }
    }
    val result = JSONObject().put("state", if (matches.isEmpty()) (if (fresh) "unknown" else "stale") else if (matches.size > 1) "ambiguous" else "known")
      .put("stale", !fresh).put("matches", JSONArray(matches))
    val mode = snapshot.optString("workItemMode")
    if (mode == "events" || mode == "orders") result.put("workItemMode", mode)
    if (matches.size == 1) {
      val client = matches.first()
      result.put("client", client)
      val clientId = client.optString("id")
      val events = objects(snapshot.optJSONArray("events")).filter { it.belongsTo(clientId) && it.start() > 0 }
      val currentOrUpcoming = events.asSequence()
        .filter { it.optString("status") in listOf("draft", "active") && it.end() >= now }
        .minWithOrNull(compareBy<JSONObject> { it.start() > now }.thenBy { it.start() })
      if (currentOrUpcoming != null) {
        result.put("event", currentOrUpcoming).put("eventTiming", if (currentOrUpcoming.start() <= now) "current" else "upcoming")
      } else {
        val closed = objects(snapshot.optJSONArray("closedEvents")).asSequence().filter { it.belongsTo(clientId) && it.start() > 0 }
        val past = (events.asSequence() + closed)
          .filter { it.optString("status") in listOf("active", "closed") && it.end() in it.start() until now }
          .maxWithOrNull(compareBy<JSONObject> { it.end() }.thenBy { it.start() })
        past?.let { result.put("event", it).put("eventTiming", "past") }
      }
    }
    return result
  }
}
