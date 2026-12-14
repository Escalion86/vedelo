package ru.escalion.vedelo.device

import android.app.KeyguardManager
import android.content.Context
import android.os.PowerManager
import org.json.JSONArray
import org.json.JSONObject

internal object CallerCoachAccess {
  // The caller's lock-screen preference never extends to the script or live advice.
  fun canShow(context: Context, generation: String): Boolean {
    val prefs = ProjectionStore.preferences(context)
    return generation == ProjectionStore.generation(context) &&
      prefs.getString("coachGeneration", null) == generation &&
      prefs.getBoolean("callerEnabled", false) && prefs.getBoolean("overlayEnabled", false) &&
      context.getSystemService(PowerManager::class.java)?.isInteractive == true &&
      context.getSystemService(KeyguardManager::class.java)?.isDeviceLocked == false &&
      (!prefs.getBoolean("biometricEnabled", false) || ProjectionStore.processUnlocked) &&
      !prefs.getBoolean("appLocked", false)
  }

  fun read(context: Context, generation: String, snapshot: JSONObject?): List<String>? {
    if (snapshot == null || !snapshot.has("coach") || !canShow(context, generation)) return null
    val identity = ProjectionStore.preferences(context).getString("identity", null) ?: return null
    return steps(snapshot, generation, identity)
  }

  internal fun steps(snapshot: JSONObject, generation: String, identityHash: String): List<String>? {
    if (snapshot.optString("generation") != generation) return null
    val coach = snapshot.optJSONObject("coach") ?: return null
    val owner = coach.opt("owner") as? String ?: return null
    if (owner.isBlank() || owner.length > 128) return null
    val expected = JSONArray().put(owner).put(owner).toString()
    if (ProjectionStore.identityHash(expected) != identityHash) return null
    val steps = coach.optJSONArray("steps") ?: return null
    if (steps.length() !in 1..12) return null
    return (0 until steps.length()).map { i ->
      val step = (steps.opt(i) as? String)?.trim() ?: return null
      if (step.length !in 1..240) return null
      step
    }
  }
}
