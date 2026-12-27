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
 * A file that another app hands over. Any app can start this one with any address, past the list of types in the manifest,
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

    OnNewIntent { appContext.currentActivity?.intent = it }

    // What was handed over since the last time, or null.
    AsyncFunction("take") Coroutine { ->
      // Android changes the intent on this thread too, so none gets lost in between.
      val intent = withContext(Dispatchers.Main) { takeIntent() } ?: return@Coroutine null
      withContext(Dispatchers.IO) { look(intent) }
    }

    // Stops once there is more than `limit`, and says how much it wrote.
    AsyncFunction("copy") Coroutine { to: Uri, limit: Long -> withContext(Dispatchers.IO) { copy(File(to.path!!), limit) } }

    Function("stop") { copying?.cancel() }
  }

  private fun takeIntent(): Intent? {
    val activity = appContext.currentActivity ?: return null
    val intent = activity.intent
    // From the list of recent apps Android starts the app again with what it was started with before.
    if (intent?.action != Intent.ACTION_SEND || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
    activity.intent = Intent(Intent.ACTION_MAIN)
    return intent
  }

  private fun look(intent: Intent): Map<String, Any?> {
    source = null
    val said = mutableMapOf<String, Any?>("several" to ((intent.clipData?.itemCount ?: 0) > 1))
    try {
      val address = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.takeIf(::isForeign) ?: return said
      said["type"] = context.contentResolver.getType(address) ?: intent.type
      context.contentResolver.query(address, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
        if (it.moveToFirst()) {
          said["name"] = it.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { at -> at >= 0 }?.let(it::getString)?.take(1000)
          said["size"] = it.getColumnIndex(OpenableColumns.SIZE).takeIf { at -> at >= 0 }?.let(it::getLong)
        }
      }
      source = address
    } catch (_: Exception) { /* The other app's fault: without a source there is no file. */ }
    return said + ("readable" to (source != null))
  }

  private fun isForeign(address: Uri): Boolean {
    // Before the "@" stands a user of the phone, and Android opens the same provider without it.
    val provider = address.authority?.substringAfterLast('@') ?: return false
    return address.scheme == ContentResolver.SCHEME_CONTENT && context.packageManager.resolveContentProvider(provider, 0)?.packageName != context.packageName
  }

  private fun copy(to: File, limit: Long): Long {
    val signal = CancellationSignal()
    copying = signal
    val file = context.contentResolver.openAssetFileDescriptor(source ?: throw IOException("Nothing to copy"), "r", signal) ?: throw IOException("No file")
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
