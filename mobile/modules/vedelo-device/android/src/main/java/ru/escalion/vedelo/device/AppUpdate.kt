package ru.escalion.vedelo.device

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.CodedException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.util.Locale
import javax.net.ssl.HttpsURLConnection

class VedeloUpdateFileProvider : FileProvider()

private val updateHosts = setOf("vedelo.ru", "cloud.escalion.ru")

internal fun appUpdateUrl(address: String): URL? {
  val uri = try {
    URI(address)
  } catch (_: URISyntaxException) {
    return null
  }
  val host = uri.host?.lowercase(Locale.ROOT) ?: return null
  val authority = uri.rawAuthority.lowercase(Locale.ROOT)
  if (uri.scheme != "https" || host !in updateHosts || uri.rawUserInfo != null || uri.rawFragment != null ||
    (authority != host && authority != "$host:443")) return null
  return uri.toURL()
}

internal data class AppUpdateIdentity(val packageName: String, val versionCode: Long, val signers: Set<String>)

internal fun isMatchingAppUpdate(installed: AppUpdateIdentity, archive: AppUpdateIdentity, expectedVersion: Int) =
  archive.packageName == installed.packageName && archive.versionCode == expectedVersion.toLong() &&
    archive.versionCode > installed.versionCode && installed.signers.isNotEmpty() && archive.signers == installed.signers

internal object AppUpdate {
  private const val cachePath = "vedelo-app-update"
  private const val authoritySuffix = ".vedelo-update"
  private const val apkMimeType = "application/vnd.android.package-archive"
  private const val maxBytes = 256L * 1024 * 1024
  private const val downloadDeadlineMs = 10L * 60 * 1_000
  private val downloadLock = Mutex()

  suspend fun download(context: Context, address: String, versionCode: Int, onProgress: (Long, Long?) -> Unit) {
    requireSupported(context)
    val url = appUpdateUrl(address) ?: throw failure("SOURCE", "Недопустимый адрес APK")
    if (currentVersion(context) >= versionCode || versionCode > 2_100_000_000) {
      throw failure("INVALID", "Номер сборки не подходит для обновления")
    }

    if (!downloadLock.tryLock()) throw failure("BUSY", "Обновление уже скачивается")
    try {
      val destination = cachedPackage(context, versionCode)
      if (verifyPackage(context, destination, versionCode)) {
        onProgress(destination.length(), destination.length())
        return
      }
      val directory = destination.parentFile ?: throw failure("STORAGE", "Кэш обновлений недоступен")
      val temporary = storageOperation {
        if (!directory.isDirectory && !directory.mkdirs()) throw IOException()
        // A killed process can leave a partial file. Keep this cache bounded by a single update.
        directory.listFiles()?.forEach { it.delete() }
        File.createTempFile("download-", ".apk", directory)
      }
      try {
        downloadTo(url, temporary, onProgress)
        if (!verifyPackage(context, temporary, versionCode)) {
          throw failure("INVALID", "APK не соответствует установленному приложению")
        }
        if (!temporary.renameTo(destination)) throw failure("STORAGE", "Не удалось сохранить APK")
      } finally {
        temporary.delete()
      }
    } finally {
      downloadLock.unlock()
    }
  }

  fun installState(context: Context, versionCode: Int): String {
    requireSupported(context)
    val file = cachedPackage(context, versionCode)
    if (versionCode <= currentVersion(context) || !file.isFile || file.length() !in 1..maxBytes) return "missing"
    return if (context.packageManager.canRequestPackageInstalls()) "ready" else "permission"
  }

  fun requestInstallPermission(context: Context, activity: Activity?) {
    requireSupported(context)
    if (context.packageManager.canRequestPackageInstalls()) return
    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", context.packageName, null))
    startAndroidActivity(activity, intent)
  }

  fun installIntent(context: Context, versionCode: Int): Intent {
    when (installState(context, versionCode)) {
      "missing" -> throw failure("MISSING", "Скачанный APK больше не доступен")
      "permission" -> throw failure("PERMISSION", "Android не разрешает установку из приложения")
    }
    val file = cachedPackage(context, versionCode)
    if (!verifyPackage(context, file, versionCode)) {
      file.delete()
      throw failure("INVALID", "APK не соответствует установленному приложению")
    }
    val uri = FileProvider.getUriForFile(context, context.packageName + authoritySuffix, file)
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, apkMimeType)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    val installer = context.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY)
      .firstOrNull()?.activityInfo ?: throw failure("INSTALLER", "Системный установщик Android недоступен")
    return intent.setComponent(ComponentName(installer.packageName, installer.name))
  }

  fun startAndroidActivity(activity: Activity?, intent: Intent) {
    if (activity == null || activity.isFinishing || activity.isDestroyed) {
      throw failure("INSTALLER", "Откройте приложение, чтобы продолжить обновление")
    }
    try {
      activity.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
      throw failure("INSTALLER", "Системный экран Android недоступен")
    } catch (_: SecurityException) {
      throw failure("PERMISSION", "Android не разрешает открыть системный экран обновления")
    }
  }

  private suspend fun downloadTo(url: URL, target: File, onProgress: (Long, Long?) -> Unit) {
    val coroutineContext = currentCoroutineContext()
    val deadline = SystemClock.elapsedRealtime() + downloadDeadlineMs
    val connection = (url.openConnection() as HttpsURLConnection).apply {
      instanceFollowRedirects = false
      connectTimeout = 15_000
      readTimeout = 20_000
      useCaches = false
      setRequestProperty("Accept-Encoding", "identity")
    }
    try {
      if (connection.responseCode != HttpURLConnection.HTTP_OK) {
        throw failure("DOWNLOAD", "Сервер не отдал APK")
      }
      val total = connection.getHeaderFieldLong("Content-Length", -1).takeIf { it >= 0 }
      if (total != null && total !in 1..maxBytes) throw failure("DOWNLOAD", "Размер APK недопустим")
      if (total != null && target.usableSpace < total) throw failure("STORAGE", "Для обновления недостаточно места")
      var received = 0L
      var lastProgress = 0L
      onProgress(received, total)
      connection.inputStream.use { input ->
        storageOperation { target.outputStream() }.use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            coroutineContext.ensureActive()
            if (SystemClock.elapsedRealtime() >= deadline) throw failure("DOWNLOAD", "Истекло время скачивания APK")
            val count = input.read(buffer)
            if (count < 0) break
            received += count
            if (received > maxBytes || total != null && received > total) {
              throw failure("DOWNLOAD", "Размер APK недопустим")
            }
            storageOperation { output.write(buffer, 0, count) }
            val now = SystemClock.elapsedRealtime()
            if (now - lastProgress >= 250) {
              onProgress(received, total)
              lastProgress = now
            }
          }
          storageOperation { output.fd.sync() }
        }
      }
      if (received == 0L || total != null && received != total) throw failure("DOWNLOAD", "APK скачан не полностью")
      onProgress(received, total)
    } catch (_: IOException) {
      throw failure("DOWNLOAD", "Не удалось скачать APK. Проверьте подключение")
    } finally {
      connection.disconnect()
    }
  }

  private inline fun <T> storageOperation(operation: () -> T): T = try {
    operation()
  } catch (_: IOException) {
    throw failure("STORAGE", "Не удалось записать APK в кэш")
  }

  @Suppress("DEPRECATION")
  private fun verifyPackage(context: Context, file: File, expectedVersion: Int): Boolean {
    if (!file.isFile || file.length() !in 1..maxBytes) return false
    val manager = context.packageManager
    // Android 10's archive parser starts verification only with GET_SIGNATURES.
    // GET_SIGNING_CERTIFICATES requests the SigningInfo returned after verification.
    val flags = PackageManager.GET_SIGNATURES or PackageManager.GET_SIGNING_CERTIFICATES
    val archive = manager.getPackageArchiveInfo(file.absolutePath, flags) ?: return false
    val installed = manager.getPackageInfo(context.packageName, flags)
    return isMatchingAppUpdate(installed.identity(), archive.identity(), expectedVersion)
  }

  private fun PackageInfo.identity() =
    AppUpdateIdentity(packageName, longVersionCode, signingInfo?.apkContentsSigners.orEmpty().map { it.toCharsString() }.toSet())

  @Suppress("DEPRECATION")
  private fun currentVersion(context: Context) = context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode

  @Suppress("DEPRECATION")
  private fun requireSupported(context: Context) {
    val info = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
    if (Manifest.permission.REQUEST_INSTALL_PACKAGES !in info.requestedPermissions.orEmpty()) {
      throw failure("PERMISSION", "Установка APK выключена в этой сборке")
    }
  }

  private fun cachedPackage(context: Context, versionCode: Int) = File(File(context.cacheDir, cachePath), "$versionCode.apk")
  private fun failure(code: String, message: String) = CodedException("APK_UPDATE_$code", message, null)
}
