package dev.reslope.sharedfile

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.CancellationSignal
import android.provider.OpenableColumns
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import androidx.core.content.IntentCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A file that another app hands over. Any app can start `ShareActivity` with any address, past the list of types in the manifest,
 * so an address is opened only if it is a stream of another app. `file:` or one of our own providers would let a stranger
 * put the app's own files on the screen, ready to be published. What the other app says of the file goes to
 * `src/shares.ts` as it is.
 */
class SharedFileModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val opening = AtomicReference<CancellationSignal?>()

  override fun definition() = ModuleDefinition {
    Name("SharedFile")

    // What was handed over since the last time, or null.
    AsyncFunction("take") Coroutine { -> ShareActivity.waiting.getAndSet(null)?.let { (number, intent) -> withContext(Dispatchers.IO) { look(intent) + ("number" to number) } } }

    Function("cancel") {
      opening.getAndSet(null)?.cancel()
      Unit
    }

    // Stops once there is more than `limit`, and says how much it wrote.
    AsyncFunction("copy") Coroutine { from: Uri, to: Uri, limit: Long -> withContext(Dispatchers.IO) { copy(from, File(to.path!!), limit) } }
  }

  private fun look(intent: Intent): Map<String, Any?> {
    val said = mutableMapOf<String, Any?>("several" to ((intent.clipData?.itemCount ?: 0) > 1))
    try {
      val address = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.takeIf(::isForeign) ?: return said
      val other = open(address) ?: return said
      other.use {
        said["type"] = it.getType(address) ?: intent.type
        it.query(address, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
          if (row.moveToFirst()) {
            said["name"] = row.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { at -> at >= 0 }?.let(row::getString)?.take(1000)
            said["size"] = row.getColumnIndex(OpenableColumns.SIZE).takeIf { at -> at >= 0 }?.let(row::getLong)
          }
        }
      }
      said["address"] = address.toString()
      said["readable"] = true
    } catch (_: Exception) { /* The other app's fault. */ }
    return said
  }

  /** With the usual way, Android ends this app together with the other one while a file is being read. */
  private fun open(address: Uri) = context.contentResolver.acquireUnstableContentProviderClient(address)

  private fun isForeign(address: Uri): Boolean {
    // Before the "@" stands a user of the phone, and Android opens the same provider without it.
    val provider = address.authority?.substringAfterLast('@') ?: return false
    return address.scheme == ContentResolver.SCHEME_CONTENT && context.packageManager.resolveContentProvider(provider, 0)?.packageName != context.packageName
  }

  private fun copy(address: Uri, to: File, limit: Long): Long {
    val signal = CancellationSignal()
    // An older copy can reach the IO dispatcher after its replacement.
    if (!to.parentFile!!.exists()) throw IOException("Dropped")
    opening.getAndSet(signal)?.cancel()
    val file = try {
      if (!to.parentFile!!.exists()) throw IOException("Dropped")
      address.takeIf(::isForeign)?.let(::open)?.use { it.openTypedAssetFileDescriptor(address, "*/*", null, signal) } ?: throw IOException("No file")
    } finally {
      opening.compareAndSet(signal, null)
    }
    val source = arrayOf(StructPollfd().apply { fd = file.fileDescriptor; events = OsConstants.POLLIN.toShort() })
    var written = 0L
    file.createInputStream().use { from ->
      to.outputStream().use { out ->
        val part = ByteArray(1 shl 16)
        while (written <= limit) {
          // Nothing ends a read that waits for the other app, so this waits first. `dropShares()` deletes the copy that nobody wants any more.
          val ready = Os.poll(source, 500) > 0
          if (!to.exists()) throw IOException("Dropped")
          if (!ready) continue
          val count = from.read(part)
          if (count < 0) break
          out.write(part, 0, count)
          written += count
        }
      }
    }
    return written
  }
}
