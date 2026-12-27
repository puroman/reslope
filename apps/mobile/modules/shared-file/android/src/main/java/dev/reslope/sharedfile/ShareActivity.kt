package dev.reslope.sharedfile

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import java.util.concurrent.atomic.AtomicReference

/**
 * What other apps start with a file. It shows nothing, keeps the file for `SharedFileModule` and opens the app. The app's own
 * activity is never started with a file: after Android has ended the app, it starts that one again with what it was started with
 * before, so an old file would come back in place of the new one.
 */
class ShareActivity : Activity() {
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    waiting.set(++last to intent)
    val app = Intent().setComponent(packageManager.getLaunchIntentForPackage(packageName)?.component)
    // The right to read the file would end with this activity.
    val withFile = Intent(app).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).apply { clipData = intent.clipData }
    try { startActivity(withFile) } catch (_: SecurityException) { startActivity(app) }
    finish()
  }

  companion object {
    private var last = 0

    /** What was handed over last, with its number. */
    internal val waiting = AtomicReference<Pair<Int, Intent>?>()
  }
}
