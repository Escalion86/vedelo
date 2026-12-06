package ru.escalion.vedelo.device

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateTest {
  @Test fun acceptsOnlyProductionHttpsSources() {
    assertEquals("cloud.escalion.ru", appUpdateUrl("https://cloud.escalion.ru/uploads/vedelo/android/release.apk")?.host)
    assertEquals(443, appUpdateUrl("https://vedelo.ru:443/downloads/release.apk?v=34")?.port)
    for (address in listOf(
      "http://vedelo.ru/update.apk",
      "https://vedelo.ru:8443/update.apk",
      "https://vedelo.ru.evil.example/update.apk",
      "https://vedelo.ru@evil.example/update.apk",
      "https://evil.example@vedelo.ru/update.apk",
      "https://@vedelo.ru/update.apk",
      "https://vedelo.ru./update.apk",
      "https://vedelo.ru/update.apk#fragment",
      "https://vedelo.ru\\@evil.example/update.apk",
      "https:///vedelo.ru/update.apk",
    )) assertNull(address, appUpdateUrl(address))
  }

  @Test fun acceptsOnlyExactNewVersionSignedByInstalledApplication() {
    val installed = AppUpdateIdentity("ru.escalion.vedelo", 34, setOf("local"))
    val candidate = installed.copy(versionCode = 35)
    assertTrue(isMatchingAppUpdate(installed, candidate, 35))
    assertFalse(isMatchingAppUpdate(installed, candidate, 36))
    assertFalse(isMatchingAppUpdate(installed, installed, 34))
    assertFalse(isMatchingAppUpdate(installed, installed.copy(versionCode = 33), 33))
    assertFalse(isMatchingAppUpdate(installed, candidate.copy(packageName = "ru.escalion.vedelo.dev"), 35))
    assertFalse(isMatchingAppUpdate(installed, candidate.copy(signers = setOf("eas")), 35))
    assertFalse(isMatchingAppUpdate(installed, candidate.copy(signers = setOf("local", "eas")), 35))
    assertFalse(isMatchingAppUpdate(installed.copy(signers = emptySet()), candidate.copy(signers = emptySet()), 35))
  }
}
