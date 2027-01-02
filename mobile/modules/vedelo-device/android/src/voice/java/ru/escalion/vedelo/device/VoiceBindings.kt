package ru.escalion.vedelo.device

import android.content.Context
import expo.modules.kotlin.modules.ModuleDefinitionBuilder
import android.net.Uri
import expo.modules.kotlin.functions.Coroutine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicLong

private val generation = AtomicLong()
private val Context.voiceRoot get() = File(noBackupFilesDir, "voice-packs")
private fun Context.choice(key: String): String {
  val preferences = getSharedPreferences("personal-voice", Context.MODE_PRIVATE)
  if (key.isNotEmpty()) {
    require(key in setOf("xenia", "eugene"))
    preferences.edit().putString("voice", key).apply()
  }
  return preferences.getString("voice", "xenia") ?: "xenia"
}

internal fun stopLocalVoice() {
  generation.incrementAndGet()
  SileroSpeech.stop()
}

internal fun ModuleDefinitionBuilder.bindVoice(context: () -> Context, visible: () -> Boolean) {
  AsyncFunction("voicePack") Coroutine { pack: String, action: String, token: String ->
    withContext(Dispatchers.IO) {
      VoicePacks.run(context().voiceRoot, pack, action, "https://vedelo.ru/api/mobile/v1/voice-packs", token)
    }
  }
  Function("voiceChoice") { key: String -> context().choice(key) }
  Function("stopVoice") { stopLocalVoice() }
  AsyncFunction("transcribeVoice") Coroutine { uri: String ->
    val ctx = context()
    withContext(Dispatchers.IO) {
      val parsed = Uri.parse(uri)
      require(parsed.scheme == "file" && parsed.authority.isNullOrEmpty())
      val recording = File(requireNotNull(parsed.path)).canonicalFile
      require(recording.path.startsWith(ctx.cacheDir.canonicalPath + File.separator) && recording.isFile)
      val root = ctx.voiceRoot
      check(VoicePacks.run(root, "gigaam4", "check", "", ""))
      GigaSpeech.transcribe(File(root, "gigaam4"), VoiceRecording.decode(recording))
    }
  }
  AsyncFunction("speakVoice") Coroutine { text: String, selected: String ->
    val ctx = context()
    val ticket = generation.incrementAndGet()
    withContext(Dispatchers.IO) {
      val voice = selected.ifEmpty { ctx.choice("") }
      val root = ctx.voiceRoot
      check(VoicePacks.run(root, "silero55", "check", "", ""))
      if (ticket == generation.get() && visible()) {
        kotlinx.coroutines.runInterruptible {
          SileroSpeech.speak(ctx.applicationContext, File(root, "silero55"), text, voice)
        }
      }
    }
  }
}
