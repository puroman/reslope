package dev.reslope.shortcuts

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutManager
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AndroidShortcutsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ReslopeAndroidShortcuts")

    Function("supported") {
      appContext.reactContext?.let(::supported) ?: false
    }

    AsyncFunction("request") { key: String, title: String, pngBase64: String ->
      val context = appContext.reactContext
      when {
        context == null -> "failed"
        Build.VERSION.SDK_INT < 26 || !supported(context) -> "unsupported"
        else -> request(context, key, title, pngBase64)
      }
    }

    // A change of launcher can stop new requests without invalidating an old pin.
    AsyncFunction("disable") { key: String ->
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 26 || shortcutUrl(key) == null) false
      else {
        ShortcutManagerCompat.disableShortcuts(context, listOf(key), null)
        true
      }
    }
  }

  // On earlier releases AndroidX can fall back to a broadcast without system confirmation.
  private fun supported(context: Context) =
    Build.VERSION.SDK_INT >= 26 && ShortcutManagerCompat.isRequestPinShortcutSupported(context)

  @RequiresApi(26)
  private fun request(context: Context, key: String, title: String, pngBase64: String): String {
    val url = shortcutUrl(key) ?: return "failed"
    val label = shortcutTitle(title) ?: return "failed"
    val icon = icon(pngBase64) ?: return "failed"
    val activity = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component
      ?.takeIf { it.packageName == context.packageName } ?: return "failed"
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setComponent(activity)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val shortcut = ShortcutInfoCompat.Builder(context, key)
      .setActivity(activity)
      .setIntent(intent)
      .setShortLabel(label)
      .setIcon(icon)
      .build()

    // Android reuses the stored label and icon for an existing ID and rejects disabled IDs.
    val manager = context.getSystemService(ShortcutManager::class.java) ?: return "failed"
    val existing = manager.pinnedShortcuts.firstOrNull { it.id == key }
    if (existing != null) {
      if (!ShortcutManagerCompat.updateShortcuts(context, listOf(shortcut))) return "failed"
      if (!existing.isEnabled) manager.enableShortcuts(listOf(key))
    }

    // Android does not notify us of cancellation. Never infer placement from this result.
    return if (ShortcutManagerCompat.requestPinShortcut(context, shortcut, null)) "requested" else "unsupported"
  }

  @RequiresApi(26)
  private fun icon(encoded: String): IconCompat? {
    val bytes = iconBytes(encoded) ?: return null
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    if (!validIcon(options.outMimeType, options.outWidth, options.outHeight)) return null
    options.inJustDecodeBounds = false
    // Keep the bitmap handed to the launcher well below the Binder transaction limit.
    if (maxOf(options.outWidth, options.outHeight) > 256) options.inSampleSize = 2
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
    return IconCompat.createWithBitmap(bitmap)
  }
}
