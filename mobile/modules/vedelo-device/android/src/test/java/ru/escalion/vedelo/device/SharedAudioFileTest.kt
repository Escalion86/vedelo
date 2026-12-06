package ru.escalion.vedelo.device

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SharedAudioFileTest {
  @Test fun keepsTheContainerExtensionFromTheDialer() {
    assertEquals(SharedAudioFile("Звонок.m4a", "audio/mp4"), resolveSharedAudioFile("Звонок.m4a", "audio/mp4a-latm", "audio/*"))
    assertEquals(SharedAudioFile("Звонок.OPUS", "audio/ogg"), resolveSharedAudioFile("Звонок.OPUS", null, "application/ogg"))
  }

  @Test fun aGenericProviderTypeCanFallBackToTheIntentOrFilename() {
    assertEquals(SharedAudioFile("Звонок.amr", "audio/amr"), resolveSharedAudioFile("Звонок", "application/octet-stream", "audio/AMR"))
    assertEquals(SharedAudioFile("Звонок.wav", "audio/wav"), resolveSharedAudioFile("Звонок.wav", "application/octet-stream", "audio/*"))
    assertNull(resolveSharedAudioFile("Звонок.wav", "application/octet-stream", "application/octet-stream"))
    assertNull(resolveSharedAudioFile("Звонок.wav", "application/octet-stream", "*/*"))
  }

  @Test fun recognizes3gppOnlyForExplicitlyNamedAmrFiles() {
    assertEquals(SharedAudioFile("Звонок.amr", "audio/amr"), resolveSharedAudioFile("Звонок.amr", "audio/3gpp", "audio/*"))
    assertNull(resolveSharedAudioFile("Звонок.3gp", "audio/3gpp", "audio/*"))
    assertNull(resolveSharedAudioFile("Звонок", "audio/3gpp", "audio/*"))
  }

  @Test fun appendsACanonicalExtensionForAnAudioTypeWithoutOne() {
    assertEquals(SharedAudioFile("Звонок.m4a", "audio/mp4"), resolveSharedAudioFile("Звонок", "audio/x-m4a", null))
    assertEquals(SharedAudioFile("Звонок.mp3", "audio/mpeg"), resolveSharedAudioFile("Звонок", "Audio/MP3; charset=utf-8", null))
    assertEquals(SharedAudioFile("Звонок.aac", "audio/aac"), resolveSharedAudioFile("Звонок", "audio/x-aac", null))
    assertEquals(150, resolveSharedAudioFile("я".repeat(150), "audio/wave", null)?.name?.length)
  }

  @Test fun onlySupportedAudioTypesOrUnambiguousAudioFilenamesAreRecognized() {
    assertNull(resolveSharedAudioFile("Звонок.m4a", "video/mp4", "audio/*"))
    assertNull(resolveSharedAudioFile("Звонок.m4a", "application/pdf", "audio/*"))
    assertNull(resolveSharedAudioFile("Звонок.flac", "audio/flac", "audio/*"))
    assertNull(resolveSharedAudioFile("Звонок", null, "audio/*"))
  }
}
