package dev.reslope.sharedfile

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.CancellationSignal
import android.provider.OpenableColumns
import androidx.core.content.IntentCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * A file that another app hands over. Any app can start `ShareActivity` with any address, past the list of types in the manifest,
 * so an address is opened only if it is a stream of another app. `file:` or one of our own providers would let a stranger
 * put the app's own files on the screen, ready to be published. What the other app says of the file goes to
 * `src/shares.ts` as it is.
 */
class SharedFileModule : Module() {
  private var source: Uri? = null
  private var copying: CancellationSignal? = null
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SharedFile")

    // What was handed over since the last time, or null.
    AsyncFunction("take") Coroutine { -> ShareActivity.waiting.getAndSet(null)?.let { withContext(Dispatchers.IO) { look(it) } } }

    // Stops once there is more than `limit`, and says how much it wrote.
    AsyncFunction("copy") Coroutine { to: Uri, limit: Long -> withContext(Dispatchers.IO) { copy(File(to.path!!), limit) } }

    Function("stop") { copying?.cancel() }
  }

  private fun look(intent: Intent): Map<String, Any?> {
    source = null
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
      source = address
    } catch (_: Exception) { /* The other app's fault: without a source there is no file. */ }
    return said + ("readable" to (source != null))
  }

  /** With the usual way, Android ends this app together with the other one while a file is being read. */
  private fun open(address: Uri) = context.contentResolver.acquireUnstableContentProviderClient(address)

  private fun isForeign(address: Uri): Boolean {
    // Before the "@" stands a user of the phone, and Android opens the same provider without it.
    val provider = address.authority?.substringAfterLast('@') ?: return false
    return address.scheme == ContentResolver.SCHEME_CONTENT && context.packageManager.resolveContentProvider(provider, 0)?.packageName != context.packageName
  }

  private fun copy(to: File, limit: Long): Long {
    val signal = CancellationSignal()
    copying = signal
    val address = source ?: throw IOException("Nothing to copy")
    val file = open(address)?.use { it.openTypedAssetFileDescriptor(address, "*/*", null, signal) } ?: throw IOException("No file")
    var written = 0L
    file.createInputStream().use { from ->
      to.outputStream().use { out ->
        val part = ByteArray(1 shl 16)
        while (written <= limit) {
          val count = from.read(part)
          if (count < 0) break
          signal.throwIfCanceled()
          out.write(part, 0, count)
          written += count
        }
      }
    }
    return written
  }
}
