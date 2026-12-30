package com.blurdrawer

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import kotlin.math.hypot

/**
 * Everything that is drawn over the app: the tint, the sliding panel and the footer. It can sit
 * inside the app's own view or in a window above the keyboard. The blur is not here, because Android
 * blurs a view from the inside (see [ProgressiveBlur]).
 */
@SuppressLint("ViewConstructor")
internal class DrawerOverlay(context: Context) : ViewGroup(context), ReactPointerEventsView {
  val panelHost = HostLayout(context)
  val footerHost = HostLayout(context)

  var side = DrawerSide.LEFT
  var slideDistance = 0f

  /** When false the panel fades without sliding, for people who turned animations off. */
  var slides = true

  /** True while touches belong to the drawer. While it closes they go to the app again. */
  var acceptsTouches = false

  var onPressOutside: (() -> Unit)? = null
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private var downX = 0f
  private var downY = 0f
  private var isPressOutside = false

  private val tintView = View(context)

  init {
    clipChildren = false
    visibility = INVISIBLE
    addView(tintView)
    addView(panelHost)
    addView(footerHost)
  }

  fun setTint(near: Int, far: Int) {
    val colors = if (side == DrawerSide.LEFT) intArrayOf(near, far) else intArrayOf(far, near)
    tintView.background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, colors)
  }

  fun render(progress: Float) {
    val shown = progress.coerceIn(0f, 1f)
    tintView.alpha = shown
    panelHost.alpha = shown
    footerHost.alpha = shown
    val offset = if (slides) (progress - 1) * slideDistance else 0f
    panelHost.translationX = if (side == DrawerSide.LEFT) offset else -offset
  }

  /** Draws the panel and footer once into textures, so moving them does not draw them again. */
  fun setMoving(moving: Boolean) {
    val type = if (moving) LAYER_TYPE_HARDWARE else LAYER_TYPE_NONE
    panelHost.setLayerType(type, null)
    footerHost.setLayerType(type, null)
  }

  /** Whether the point, in this view's coordinates, is on the panel. */
  private fun isOnPanel(x: Float, y: Float): Boolean {
    val panel = panelHost.getChildAt(0) ?: return false
    val panelX = x - panelHost.translationX
    return panelX >= panel.left && panelX < panel.right && y >= panel.top && y < panel.bottom
  }

  override val pointerEvents: PointerEvents
    get() = if (acceptsTouches) PointerEvents.AUTO else PointerEvents.NONE

  override fun dispatchTouchEvent(event: MotionEvent): Boolean =
    acceptsTouches && super.dispatchTouchEvent(event)

  /** Gets only the touches that nothing in the panel or footer wanted. */
  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downX = event.x
        downY = event.y
        isPressOutside = !isOnPanel(event.x, event.y)
      }
      MotionEvent.ACTION_MOVE ->
        if (hypot(event.x - downX, event.y - downY) > touchSlop) {
          isPressOutside = false
        }
      MotionEvent.ACTION_UP -> {
        if (isPressOutside) {
          onPressOutside?.invoke()
        }
        isPressOutside = false
      }
      MotionEvent.ACTION_CANCEL -> isPressOutside = false
    }
    return true
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    for (index in 0 until childCount) {
      getChildAt(index).layout(0, 0, right - left, bottom - top)
    }
  }
}

/** Holds React Native views without laying them out, because React Native does that itself. */
internal class HostLayout(context: Context) : ViewGroup(context), ReactPointerEventsView {
  /** The height in pixels over which the content fades out at the bottom. */
  var bottomFade = 0f
    set(value) {
      if (field != value) {
        field = value
        updateFade()
        invalidate()
      }
    }
  private val fadePaint = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OUT) }

  init {
    clipChildren = false
  }

  /** Touches only count for what is inside. */
  override val pointerEvents: PointerEvents = PointerEvents.BOX_NONE

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateFade()
  }

  private fun updateFade() {
    fadePaint.shader = if (bottomFade > 0) {
      LinearGradient(
        0f, height - bottomFade, 0f, height.toFloat(), Color.TRANSPARENT, Color.BLACK, Shader.TileMode.CLAMP
      )
    } else {
      null
    }
  }

  override fun dispatchDraw(canvas: Canvas) {
    if (bottomFade <= 0) {
      super.dispatchDraw(canvas)
      return
    }
    // The fade takes away from what is drawn here, so it needs a layer of its own.
    val layer = canvas.saveLayer(0f, 0f, width.toFloat(), height.toFloat(), null)
    super.dispatchDraw(canvas)
    canvas.drawRect(0f, height - bottomFade, width.toFloat(), height.toFloat(), fadePaint)
    canvas.restoreToCount(layer)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit
}
