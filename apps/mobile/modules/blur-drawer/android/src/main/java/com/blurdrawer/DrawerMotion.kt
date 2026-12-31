package com.blurdrawer

import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

/** The numbers and formulas of the motion. `ios/DrawerMotion.swift` holds the same ones. */
internal object DrawerMotion {
  /** A critically damped spring: it arrives fast and never swings past the end on its own. */
  private const val RESPONSE = 0.35f
  private const val FREQUENCY = (2 * PI / RESPONSE).toFloat()

  /** How far ahead, in seconds, the release speed is followed to decide where the drawer lands. */
  private const val PROJECTION = 0.12f
  private const val RUBBER_BAND_STRENGTH = 0.55f

  /** Where the spring is after [time] seconds, as distance from the end. */
  fun springOffset(offset: Float, velocity: Float, time: Float): Float =
    (offset + (velocity + FREQUENCY * offset) * time) * exp(-FREQUENCY * time)

  fun springVelocity(offset: Float, velocity: Float, time: Float): Float {
    val c = velocity + FREQUENCY * offset
    return (c - FREQUENCY * (offset + c * time)) * exp(-FREQUENCY * time)
  }

  /** The distance shown for a drag of [distance] past the end. */
  fun rubberBand(distance: Float, dimension: Float): Float {
    if (distance <= 0 || dimension <= 0) return 0f
    return (1 - 1 / (distance * RUBBER_BAND_STRENGTH / dimension + 1)) * dimension
  }

  /** The drag that shows as [shown]. It lets a finger catch a stretched drawer without a jump. */
  fun inverseRubberBand(shown: Float, dimension: Float): Float {
    if (shown <= 0 || dimension <= 0) return 0f
    val ratio = min(shown / dimension, 0.99f)
    return dimension / RUBBER_BAND_STRENGTH * (ratio / (1 - ratio))
  }

  /** Finger travel to drawer progress. 0 is closed, 1 is open, above 1 is stretched. */
  fun progressForTravel(travel: Float, slide: Float, dimension: Float): Float {
    if (slide <= 0) return 0f
    if (travel <= slide) return max(0f, travel / slide)
    return 1 + rubberBand(travel - slide, dimension) / slide
  }

  fun travelForProgress(progress: Float, slide: Float, dimension: Float): Float {
    if (progress <= 1) return max(0f, progress) * slide
    return slide + inverseRubberBand((progress - 1) * slide, dimension)
  }

  fun shouldOpen(progress: Float, velocity: Float): Boolean = progress + velocity * PROJECTION > 0.5f

  /** [width] and the result are in dp. */
  fun defaultSlideDistance(width: Float): Float = min(width, 430f) * 0.4f

  /** The share of the full radius at [distance] from the drawer's side, both from 0 to 1. */
  fun blurStrength(distance: Float, falloff: Float): Float {
    val x = distance.coerceIn(0f, 1f)
    val ease = x * x * (3 - 2 * x)
    return 1 - (1 - falloff) * ease
  }
}
