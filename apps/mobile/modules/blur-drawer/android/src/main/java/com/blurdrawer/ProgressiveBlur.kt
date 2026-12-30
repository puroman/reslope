package com.blurdrawer

import android.graphics.BlendMode
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.view.View
import androidx.annotation.RequiresApi
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.max

/**
 * Blurs a view with a radius that changes from one side to the other.
 *
 * It mixes a few whole blurs, each half as strong as the one before it, through gradients. Between
 * two neighbours the mix looks like the radius in between, the way mipmaps do. The system blur works
 * on a small copy when the radius is large, so this stays cheap on a full screen, where one shader
 * with a changing radius has to read about a hundred pixels for every pixel it draws. It also works
 * from Android 12, one version before runtime shaders.
 */
internal class ProgressiveBlur(private val target: View) {
  /** The standard deviation of the blur at the drawer's side, in pixels. */
  var maximumSigma = 0f
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }
  var falloff = 0.3f
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }
  var side = DrawerSide.LEFT
    set(value) {
      if (field != value) {
        field = value
        invalidate()
      }
    }

  private var amount = 0f
  private var drawnSigma = -1f
  private var masks: List<Shader> = emptyList()
  private var masksWidth = 0
  private var levels: FloatArray = floatArrayOf()

  fun setAmount(value: Float) {
    amount = value.coerceIn(0f, 1f)
    update()
  }

  private fun invalidate() {
    masksWidth = 0
    drawnSigma = -1f
    update()
  }

  private fun update() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      updateEffect()
    }
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun updateEffect() {
    val sigma = amount * maximumSigma
    if (sigma < MINIMUM_SIGMA || target.width == 0) {
      if (drawnSigma != 0f) {
        drawnSigma = 0f
        target.setRenderEffect(null)
      }
      return
    }
    if (abs(sigma - drawnSigma) < SIGMA_STEP && masksWidth == target.width) {
      return
    }
    if (masksWidth != target.width) {
      buildMasks(target.width)
    }
    drawnSigma = sigma

    // The weakest blur lies at the bottom, everywhere. The stronger ones cover it towards the side.
    var effect = blur(sigma * levels[0])
    for (index in 1 until levels.size) {
      val masked = RenderEffect.createBlendModeEffect(
        blur(sigma * levels[index]),
        RenderEffect.createShaderEffect(masks[index - 1]),
        BlendMode.DST_IN
      )
      effect = RenderEffect.createBlendModeEffect(effect, masked, BlendMode.SRC_OVER)
    }
    target.setRenderEffect(effect)
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun blur(sigma: Float): RenderEffect {
    // The system turns the radius it gets into a standard deviation with this formula.
    val radius = max(0.01f, (sigma - 0.5f) / 0.57735f)
    return RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
  }

  private fun buildMasks(width: Int) {
    masksWidth = width
    val weakest = falloff.coerceIn(0.04f, 1f)
    // One level per halving of the radius, so neighbours are close enough to mix unseen.
    val steps = if (weakest > 0.95f) 0 else max(1, Math.round(-ln(weakest) / ln(2f)))
    levels = FloatArray(steps + 1) { weakest * Math.pow((1.0 / weakest), it / max(steps, 1).toDouble()).toFloat() }

    masks = (1..steps).map { level ->
      val colors = IntArray(STOPS)
      val positions = FloatArray(STOPS)
      for (stop in 0 until STOPS) {
        val position = stop / (STOPS - 1f)
        val distance = if (side == DrawerSide.LEFT) position else 1 - position
        val strength = DrawerMotion.blurStrength(distance, weakest)
        val share = (strength - levels[level - 1]) / (levels[level] - levels[level - 1])
        positions[stop] = position
        colors[stop] = Color.argb(share.coerceIn(0f, 1f), 0f, 0f, 0f)
      }
      LinearGradient(0f, 0f, width.toFloat(), 0f, colors, positions, Shader.TileMode.CLAMP)
    }
  }

  companion object {
    /** Below this a blur cannot be seen, and drawing the view directly is free. */
    private const val MINIMUM_SIGMA = 0.6f
    private const val SIGMA_STEP = 0.15f
    private const val STOPS = 24

    val isSupported: Boolean
      get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  }
}
