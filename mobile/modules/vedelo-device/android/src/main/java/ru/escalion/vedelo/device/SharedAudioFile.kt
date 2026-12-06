package ru.escalion.vedelo.device

import java.util.Locale

internal data class SharedAudioFile(val name: String, val mime: String)

private val preferredAudioExtensions = mapOf(
  "audio/mpeg" to "mp3",
  "audio/mp4" to "m4a",
  "audio/aac" to "aac",
  "audio/wav" to "wav",
  "audio/amr" to "amr",
  "audio/ogg" to "ogg",
)
private val audioMimeByExtension = preferredAudioExtensions.entries.associate { (mime, extension) -> extension to mime } +
  ("opus" to "audio/ogg")
private val audioMimeAliases = mapOf(
  "audio/mp3" to "audio/mpeg",
  "audio/mpeg3" to "audio/mpeg",
  "audio/x-mp3" to "audio/mpeg",
  "audio/m4a" to "audio/mp4",
  "audio/x-m4a" to "audio/mp4",
  "audio/mp4a-latm" to "audio/aac",
  "audio/aacp" to "audio/aac",
  "audio/x-aac" to "audio/aac",
  "audio/x-wav" to "audio/wav",
  "audio/wave" to "audio/wav",
  "audio/vnd.wave" to "audio/wav",
  "audio/amr-wb" to "audio/amr",
  "audio/3gpp-amr" to "audio/amr",
  "application/ogg" to "audio/ogg",
  "audio/opus" to "audio/ogg",
  "audio/x-ogg" to "audio/ogg",
)
private val genericMimeTypes = setOf("", "*/*", "audio/*", "application/octet-stream")

private fun normalizedMime(value: String?) = value.orEmpty().substringBefore(';').trim().lowercase(Locale.ROOT)

internal fun resolveSharedAudioFile(name: String, providerType: String?, intentType: String?): SharedAudioFile? {
  val providerMime = normalizedMime(providerType)
  val mime = if (providerMime in genericMimeTypes) normalizedMime(intentType) else providerMime
  val mimeFromName = audioMimeByExtension[name.substringAfterLast('.', "").lowercase(Locale.ROOT)]
  // 3GPP can refer to a different container; only an explicitly named .amr is usable here.
  if (mime == "audio/3gpp" && mimeFromName == "audio/amr") return SharedAudioFile(name, mimeFromName)
  val canonicalMime = audioMimeAliases[mime] ?: mime.takeIf(preferredAudioExtensions::containsKey)
  if (canonicalMime == null && mime != "audio/*") return null
  // Some providers label an AAC track as audio/mp4a-latm even when its file container is M4A.
  if (mimeFromName != null) return SharedAudioFile(name, mimeFromName)
  if (canonicalMime == null) return null
  val extension = preferredAudioExtensions.getValue(canonicalMime)
  return SharedAudioFile("${name.take(149 - extension.length)}.$extension", canonicalMime)
}
