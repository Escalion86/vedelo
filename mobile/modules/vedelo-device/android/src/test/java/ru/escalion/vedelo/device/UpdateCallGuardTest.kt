package ru.escalion.vedelo.device

import android.media.AudioManager
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateCallGuardTest {
  @Test fun noAudioServiceOrUnknownModeDoesNotBlockTheApp() {
    for (mode in listOf(null, AudioManager.MODE_NORMAL, AudioManager.MODE_INVALID, 999)) {
      assertFalse(UpdateCallGuard.shouldDefer(mode, false, 36))
      assertTrue(UpdateCallGuard.shouldDefer(mode, true, 36))
    }
  }

  @Test fun ringtonePhoneCallAndInternetCallDeferTheUpdate() {
    for (mode in listOf(AudioManager.MODE_RINGTONE, AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION)) {
      assertTrue(UpdateCallGuard.shouldDefer(mode, false, 29))
    }
    assertTrue(UpdateCallGuard.shouldDefer(AudioManager.MODE_CALL_SCREENING, false, 30))
    assertTrue(UpdateCallGuard.shouldDefer(AudioManager.MODE_CALL_REDIRECT, false, 33))
    assertTrue(UpdateCallGuard.shouldDefer(AudioManager.MODE_COMMUNICATION_REDIRECT, false, 33))
  }
}
