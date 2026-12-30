package dev.reslope.shortcuts

import java.util.Base64
import org.junit.Assert.*
import org.junit.Test

class ShortcutTest {
  private val key = "0123456789abcdef0123456789abcdef"

  @Test fun onlyLocalKeysBecomeLinks() {
    assertEquals("dev.reslope.app:/launch/$key", shortcutUrl(key))
    for (bad in listOf(key.uppercase(), key.drop(1), key + "\n", key + "?x", key + "/path", "a".repeat(31) + "g")) {
      assertNull(shortcutUrl(bad))
    }
  }

  @Test fun labelsAllowPunctuationAndUnicodeButStayOnOneLine() {
    assertEquals("🌱 План / 1", shortcutTitle(" 🌱 План / 1 "))
    for (bad in listOf(" ", "a".repeat(129), "a\u0000b", "a\nb", "a\u2028b")) assertNull(shortcutTitle(bad))
  }

  @Test fun limitEncodedBytesDecodedBytesAndPixelsBeforeBitmapAllocation() {
    fun encoded(size: Int) = Base64.getEncoder().encodeToString(ByteArray(size))
    val limit = 1024 * 1024
    assertEquals(limit, iconBytes(encoded(limit))?.size)
    // One extra byte fits into the same number of base64 characters.
    assertNull(iconBytes(encoded(limit + 1)))
    assertNull(iconBytes(encoded(limit + 3)))
    assertNull(iconBytes("data:image/png;base64,AAAA"))
    assertNull(iconBytes(""))
    assertTrue(validIcon("image/png", 512, 512))
    assertFalse(validIcon("image/jpeg", 512, 512))
    assertFalse(validIcon("image/png", 1, 513))
    assertFalse(validIcon("image/png", 513, 1))
    assertFalse(validIcon(null, -1, -1))
  }
}
