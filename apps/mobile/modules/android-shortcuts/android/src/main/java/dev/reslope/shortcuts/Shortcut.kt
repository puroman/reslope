package dev.reslope.shortcuts

import androidx.annotation.RequiresApi
import java.util.Base64

private val keyPattern = Regex("[0-9a-f]{32}")
private const val MAX_BYTES = 1024 * 1024

internal fun shortcutUrl(key: String): String? =
  if (keyPattern.matches(key)) "dev.reslope.app:/launch/$key" else null

internal fun shortcutTitle(title: String): String? {
  if (title.length !in 1..128 || title.any { it.isISOControl() || it == '\u2028' || it == '\u2029' }) return null
  return title.trim().ifEmpty { null }
}

@RequiresApi(26)
internal fun iconBytes(encoded: String): ByteArray? {
  if (encoded.length !in 1..((MAX_BYTES + 2) / 3 * 4)) return null
  return try {
    Base64.getDecoder().decode(encoded).takeIf { it.size in 1..MAX_BYTES }
  } catch (_: IllegalArgumentException) { null }
}

internal fun validIcon(type: String?, width: Int, height: Int) =
  type == "image/png" && width in 1..512 && height in 1..512
