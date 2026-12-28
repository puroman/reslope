package dev.reslope.photopicker

/** What a server takes at most. */
internal const val MOST_BYTES = 5 * 1024 * 1024
private const val MOST_PIXELS = 16_000_000
private const val MOST_EDGE = 8192

/** How many pixels of a side become one: 1, 2, 4 and so on. `Photo.swift` has the same rule. */
internal fun shrink(width: Int, height: Int): Int {
  var by = 1
  while (maxOf(width, height) / by > MOST_EDGE || (width / by).toLong() * (height / by) > MOST_PIXELS) by *= 2
  return by
}
