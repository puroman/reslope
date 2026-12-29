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

/** How a stored photo gets upright by its EXIF orientation, as `Matrix.setValues` takes it. Null if it stays as it is, also without one that is known. */
internal fun upright(orientation: Int): FloatArray? = when (orientation) {
  2 -> turn(-1f, 0f, 0f, 1f) // mirrored
  3 -> turn(-1f, 0f, 0f, -1f)
  4 -> turn(1f, 0f, 0f, -1f) // upside down in a mirror
  5 -> turn(0f, 1f, 1f, 0f) // transpose
  6 -> turn(0f, -1f, 1f, 0f)
  7 -> turn(0f, -1f, -1f, 0f) // transverse
  8 -> turn(0f, 1f, -1f, 0f)
  else -> null
}

private fun turn(xOfX: Float, xOfY: Float, yOfX: Float, yOfY: Float) = floatArrayOf(xOfX, xOfY, 0f, yOfX, yOfY, 0f, 0f, 0f, 1f)
