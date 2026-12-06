package ru.escalion.vedelo.device

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CallerLookupTest {
  private val now = 1_000_000_000L
  private fun snapshot() = JSONObject("""{
    "syncedAt":1000000000,
    "clients":[{"id":"a","name":"Имя","phones":["89991112233"]}],
    "events":[
      {"id":"closed","clientId":"a","status":"closed","start":900000000,"end":1200000000},
      {"id":"future","clientId":"a","status":"active","start":1100000000,"end":1200000000},
      {"id":"current","clientIds":["b","a"],"status":"draft","start":900000000,"end":1010000000},
      {"id":"old","clientId":"a","status":"active","start":800000000,"end":900000000}
    ]
  }""")
  @Test fun currentIntervalWinsOverFutureAndIncludesAdditionalContact() {
    val result = CallerLookup.find(snapshot(), "+7 (999) 111-22-33", now)
    assertEquals("known", result.getString("state"))
    assertEquals("current", result.getJSONObject("event").getString("id"))
    assertEquals("current", result.getString("eventTiming"))
    assertEquals("draft", result.getJSONObject("event").getString("status"))
  }
  @Test fun upcomingWorkWinsOverPastWork() {
    val data = snapshot()
    data.getJSONArray("events").remove(2)
    val result = CallerLookup.find(data, "79991112233", now)
    assertEquals("future", result.getJSONObject("event").getString("id"))
    assertEquals("upcoming", result.getString("eventTiming"))
  }
  @Test fun pastFallbackUsesMostRecentEndAndOnlyParticipatingClientsAndEligibleStatuses() {
    val data = snapshot()
    data.put("events", JSONArray("""[
      {"id":"passed-active","clientId":"a","status":"active","start":925000000,"end":950000000},
      {"id":"passed-draft","clientId":"a","status":"draft","start":980000000,"end":990000000},
      {"id":"canceled","clientId":"a","status":"canceled","start":980000000,"end":995000000}
    ]"""))
    data.put("closedEvents", JSONArray("""[
      {"id":"passed-closed","clientIds":["b","a"],"status":"closed","start":900000000,"end":960000000},
      {"id":"unrelated","clientId":"b","status":"closed","start":980000000,"end":990000000},
      {"id":"not-ended","clientId":"a","status":"closed","start":980000000,"end":1010000000},
      {"id":"invalid-start","clientId":"a","status":"closed","end":999000000}
    ]"""))
    val result = CallerLookup.find(data, "79991112233", now)
    assertEquals("passed-closed", result.getJSONObject("event").getString("id"))
    assertEquals("past", result.getString("eventTiming"))
  }
  @Test fun oldProjectionCanUsePassedActiveWorkWithOnlyAStartDate() {
    val data = snapshot().put("events", JSONArray("""[
      {"id":"legacy","clientId":"a","status":"active","start":990000000}
    ]"""))
    val result = CallerLookup.find(data, "79991112233", now)
    assertEquals("legacy", result.getJSONObject("event").getString("id"))
    assertEquals("past", result.getString("eventTiming"))
  }
  @Test fun workItemTerminologyIsOptionalAndReturnedEvenWithoutAMatchOrWork() {
    assertFalse(CallerLookup.find(snapshot(), "79991112233", now).has("workItemMode"))
    val orders = snapshot().put("workItemMode", "orders")
    assertEquals("orders", CallerLookup.find(orders, "79991112233", now).getString("workItemMode"))
    assertEquals("orders", CallerLookup.find(orders, "70000000000", now).getString("workItemMode"))
    orders.remove("events")
    val withoutWork = CallerLookup.find(orders, "79991112233", now)
    assertFalse(withoutWork.has("event"))
    assertEquals("orders", withoutWork.getString("workItemMode"))
    val invalid = snapshot().put("workItemMode", "other")
    assertFalse(CallerLookup.find(invalid, "79991112233", now).has("workItemMode"))
  }
  @Test fun duplicatesNeverSilentlyChooseTheFirstClient() {
    val data = snapshot()
    data.getJSONArray("clients").put(JSONObject("""{"id":"b","phones":["+79991112233"]}"""))
    val result = CallerLookup.find(data, "79991112233", now)
    assertEquals("ambiguous", result.getString("state"))
    assertFalse(result.has("client")); assertFalse(result.has("event"))
  }
  @Test fun unknownStaleAndUnavailableAreDifferentStates() {
    assertEquals("unavailable", CallerLookup.find(null, "79991112233", now).getString("state"))
    assertEquals("unknown", CallerLookup.find(snapshot(), "70000000000", now).getString("state"))
    assertEquals("stale", CallerLookup.find(snapshot().put("syncedAt", 1), "70000000000", now).getString("state"))
  }
  @Test fun noRawNumberRequiredForNormalizationAndEmptyCannotMatch() {
    assertEquals("79991112233", CallerLookup.normalize("999 111-22-33"))
    assertEquals("unknown", CallerLookup.find(snapshot(), "", now).getString("state"))
  }
}
