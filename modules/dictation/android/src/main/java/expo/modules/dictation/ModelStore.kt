package expo.modules.dictation

import android.content.Context
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.GZIPInputStream

internal class PackFile : Record {
  @Field val name: String = ""
  @Field val url: String = ""
  @Field val bytes: Long = 0
  @Field val sha256: String = ""
}

internal fun problem(reason: String, cause: Throwable? = null) =
  CodedException(reason, "Dictation: $reason", cause)

/** Speech models on this device, unpacked. They are large and can be downloaded again, so they are not backed up. */
internal class ModelStore(context: Context) {
  private val folder = File(context.noBackupFilesDir, "dictation")
  @Volatile private var cancelled = false

  // The hash in the name makes a newer model a different file.
  fun fileOf(file: PackFile) = File(folder, file.sha256.take(12) + "-" + file.name)

  fun cancel() {
    cancelled = true
  }

  fun download(file: PackFile, onProgress: (Long) -> Unit) {
    cancelled = false
    val target = fileOf(file)
    if (target.exists()) return
    folder.mkdirs()
    val part = File(folder, target.name + ".part")
    val unpacked = File(folder, target.name + ".tmp")
    // Room for the rest of the download and the unpacked copy, which is up to a third larger.
    val needed = file.bytes - part.length() + file.bytes * 3 / 2
    if (folder.usableSpace < needed) throw problem("storage")
    try {
      if (part.length() > file.bytes) part.delete()
      if (part.length() < file.bytes) fetch(file, part, onProgress)
      if (sha256(part) != file.sha256) {
        part.delete()
        throw problem("failed")
      }
      GZIPInputStream(part.inputStream().buffered()).use { from ->
        FileOutputStream(unpacked).use { to ->
          from.copyTo(to)
          to.fd.sync()
        }
      }
      folder.listFiles { f -> f.name.endsWith("-" + file.name) }?.forEach { it.delete() }
      if (!unpacked.renameTo(target)) throw problem("storage")
      part.delete()
    } catch (e: IOException) {
      unpacked.delete()
      throw problem(if (folder.usableSpace < file.bytes) "storage" else "failed", e)
    }
  }

  private fun fetch(file: PackFile, part: File, onProgress: (Long) -> Unit) {
    val connection = try {
      URL(file.url).openConnection() as HttpURLConnection
    } catch (e: IOException) {
      throw problem("network", e)
    }
    try {
      connection.connectTimeout = 20_000
      connection.readTimeout = 30_000
      connection.setRequestProperty("Accept-Encoding", "identity")
      val saved = part.length()
      if (saved > 0) connection.setRequestProperty("Range", "bytes=$saved-")
      val status = try {
        connection.responseCode
      } catch (e: IOException) {
        throw problem("network", e)
      }
      if (status != 200 && status != 206) throw problem("network")
      var done = if (status == 206) saved else 0L
      var reported = 0L
      FileOutputStream(part, status == 206).use { out ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          if (cancelled) throw problem("failed")
          val n = try {
            connection.inputStream.read(buffer)
          } catch (e: IOException) {
            throw problem("network", e)
          }
          if (n < 0) break
          out.write(buffer, 0, n)
          done += n
          if (done > file.bytes) {
            out.channel.truncate(0)
            throw problem("failed")
          }
          if (done - reported >= 500_000 || done == file.bytes) {
            reported = done
            onProgress(done)
          }
        }
      }
      if (done < file.bytes) throw problem("network")
    } finally {
      connection.disconnect()
    }
  }

  private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        digest.update(buffer, 0, n)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }
}
