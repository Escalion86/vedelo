package ru.escalion.vedelo.device

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CallerCoachAccessTest {
  private val identity = ProjectionStore.identityHash("""["owner","owner"]""")
  private val coach = JSONObject().put("owner", "owner").put("steps", JSONArray().put(" Спросите имя "))
  private val snapshot = JSONObject().put("generation", "session").put("coach", coach)

  @Test fun onlyOwnProjectionFromCurrentSessionIsAccepted() {
    assertEquals(listOf("Спросите имя"), CallerCoachAccess.steps(snapshot, "session", identity))
    assertNull(CallerCoachAccess.steps(snapshot, "new", identity))
    assertNull(CallerCoachAccess.steps(snapshot, "session", ProjectionStore.identityHash("""["owner","other"]""")))
    coach.put("owner", "other")
    assertNull(CallerCoachAccess.steps(snapshot, "session", identity))
    snapshot.remove("coach")
    assertNull(CallerCoachAccess.steps(snapshot, "session", identity))
  }

  @Test fun rejectsMalformedScriptsAsAWhole() {
    for (steps in listOf(JSONArray(), JSONArray().put(" "), JSONArray().put("a".repeat(241)),
      JSONArray().put("first").put(false), JSONArray(List(13) { "step" }))) {
      coach.put("steps", steps)
      assertNull(CallerCoachAccess.steps(snapshot, "session", identity))
    }
  }
}
