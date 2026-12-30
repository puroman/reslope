package com.blurdrawer

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.uimanager.events.NativeGestureUtil
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.max

/**
 * The app's content with a drawer over it. It owns the gestures and the state. JavaScript only says
 * "open" or "close" and hears where the drawer went.
 */
@SuppressLint("ViewConstructor")
class BlurDrawerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onNativeStateChange by EventDispatcher<Map<String, Any>>()
  private val onNativeTransitionEnd by EventDispatcher<Map<String, Any>>()
  private val onNativeProgress by EventDispatcher<Map<String, Any>>()

  // region Props

  var openProp = false
  var eventCountProp = 0
  var side = DrawerSide.LEFT
  var gestureEnabled = true

  /** How far from the side an opening drag may start. Below 0 is anywhere. */
  var edgeWidthDp = -1f
  var slideDistanceDp = -1f
  var blurRadiusDp = 0f
  var blurFalloff = 0.3f
  var tintNear = 0
  var tintFar = 0
  var bottomFadeDp = 0f
  var overKeyboard = true
  var closeOnPressOutside = true
  var emitsProgress = false

  // endregion
  // region State

  private enum class Phase { RESTING, DRAGGING, SETTLING }

  private var phase = Phase.RESTING
  private var isOpen = false
  private var progress = 0f
  private var hasCommittedProps = false

  /** Counts the changes that started here, so an older `open` prop on its way cannot undo them. */
  private var eventCount = 0
  private var dragStartTravel = 0f

  private var springEnd = 0f
  private var springOffset = 0f
  private var springVelocity = 0f
  private var springStartNanos = 0L

  private val density = resources.displayMetrics.density
  private val contentHost = HostLayout(context)
  private val overlay = DrawerOverlay(context)
  private val blur = ProgressiveBlur(contentHost)
  private val reactChildren = mutableListOf<View>()
  private var drawerWindow: DrawerWindow? = null

  private val drag = DrawerDrag(this, this) { event ->
    NativeGestureUtil.notifyNativeGestureStarted(this, event)
  }

  // endregion

  init {
    clipChildren = false
    super.addView(contentHost, -1, generateDefaultLayoutParams())
    super.addView(overlay, -1, generateDefaultLayoutParams())
    overlay.onPressOutside = {
      if (closeOnPressOutside) {
        close()
      }
    }
  }

  // region Children

  val reactChildCount: Int
    get() = reactChildren.size

  fun reactChildAt(index: Int): View? = reactChildren.getOrNull(index)

  fun addReactChild(child: View, index: Int) {
    reactChildren.add(index, child)
    when (child) {
      is BlurDrawerPanelView -> overlay.panelHost.addView(child)
      is BlurDrawerFooterView -> overlay.footerHost.addView(child)
      else -> contentHost.addView(child)
    }
  }

  fun removeReactChildAt(index: Int) {
    reactChildren.getOrNull(index)?.let { removeReactChild(it) }
  }

  fun removeReactChild(child: View) {
    reactChildren.remove(child)
    (child.parent as? HostLayout)?.removeView(child)
  }

  // endregion
  // region Layout

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    contentHost.layout(0, 0, right - left, bottom - top)
    if (overlay.parent === this) {
      overlay.layout(0, 0, right - left, bottom - top)
    }
    if (changed) {
      // The blur needs the width of the content, which it has only now.
      render(currentProgress)
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    drawerWindow?.requestLayout()
    overlay.slideDistance = slideDistance
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    // The screen went away. Nothing may stay behind above the keyboard.
    if (phase != Phase.RESTING) {
      rest(if (isOpen) 1f else 0f)
    }
    moveOverlayInline()
  }

  fun destroy() {
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    moveOverlayInline()
  }

  private val slideDistance: Float
    get() = density * if (slideDistanceDp >= 0) {
      slideDistanceDp
    } else {
      DrawerMotion.defaultSlideDistance(width / density)
    }

  // endregion
  // region Props

  fun commitProps() {
    overlay.side = side
    overlay.slideDistance = slideDistance
    overlay.slides = !areAnimationsOff()
    overlay.setTint(tintNear, tintFar)
    overlay.panelHost.bottomFade = bottomFadeDp * density
    blur.side = side
    blur.falloff = blurFalloff
    blur.maximumSigma = blurRadiusDp * density

    if (!hasCommittedProps) {
      hasCommittedProps = true
      if (openProp) {
        isOpen = true
        rest(1f)
      } else {
        render(0f)
      }
      return
    }
    if (eventCountProp < eventCount || openProp == isOpen) {
      if (phase == Phase.RESTING) {
        render(progress)
      }
      return
    }
    // JavaScript wins over the finger.
    drag.cancel()
    settle(openProp)
  }

  private fun areAnimationsOff(): Boolean =
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

  // endregion
  // region Moving

  private val currentProgress: Float
    get() = progress

  private val frameCallback = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      if (phase != Phase.SETTLING) return
      if (springStartNanos == 0L) {
        // The first frame moves already. Waiting a frame here would show as a pause after the drag.
        springStartNanos = frameTimeNanos - frameIntervalNanos()
      }
      val time = max(0L, frameTimeNanos - springStartNanos) / 1e9f
      val offset = DrawerMotion.springOffset(springOffset, springVelocity, time)
      val velocity = DrawerMotion.springVelocity(springOffset, springVelocity, time)
      if (abs(offset) < 0.0015f && abs(velocity) < 0.02f) {
        val open = isOpen
        rest(springEnd)
        onNativeTransitionEnd(mapOf("open" to open))
        return
      }
      progress = max(0f, springEnd + offset)
      render(progress)
      report(progress)
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  private fun frameIntervalNanos(): Long {
    val rate = display?.refreshRate ?: 60f
    return (1e9f / max(rate, 30f)).toLong()
  }

  /** In progress per second. */
  private val currentVelocity: Float
    get() {
      if (phase != Phase.SETTLING || springStartNanos == 0L) return 0f
      val time = max(0L, System.nanoTime() - springStartNanos) / 1e9f
      return DrawerMotion.springVelocity(springOffset, springVelocity, time)
    }

  /** Runs the spring from wherever the drawer is. Without a [velocity] it keeps the one it has. */
  private fun settle(open: Boolean, velocity: Float = currentVelocity) {
    if (open) {
      raiseAboveKeyboardIfNeeded()
    } else {
      stopTyping()
    }
    isOpen = open
    springEnd = if (open) 1f else 0f
    springOffset = progress - springEnd
    springVelocity = velocity
    springStartNanos = 0L
    phase = Phase.SETTLING
    show()
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  private fun rest(value: Float) {
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    phase = Phase.RESTING
    progress = value
    render(value)
    show()
    report(value)
    if (value <= 0f) {
      moveOverlayInline()
    }
  }

  private fun render(value: Float) {
    overlay.render(value)
    blur.setAmount(value)
    drawerWindow?.setKeyboardBlur((value.coerceIn(0f, 1f) * blurRadiusDp * density * KEYBOARD_BLUR_SHARE).toInt())
  }

  /** Matches visibility, touches and accessibility to the state. */
  private fun show() {
    val visible = isOpen || progress > 0 || phase != Phase.RESTING
    overlay.visibility = if (visible) VISIBLE else INVISIBLE
    overlay.setMoving(phase != Phase.RESTING)
    if (overlay.acceptsTouches != isOpen) {
      overlay.acceptsTouches = isOpen
      contentHost.importantForAccessibility =
        if (isOpen) IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else IMPORTANT_FOR_ACCESSIBILITY_AUTO
    }
    drawerWindow?.updateTouchable()
    requestHighFrameRate(phase != Phase.RESTING)
  }

  private fun requestHighFrameRate(on: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      requestedFrameRate =
        if (on) REQUESTED_FRAME_RATE_CATEGORY_HIGH else REQUESTED_FRAME_RATE_CATEGORY_DEFAULT
    }
  }

  private fun report(value: Float) {
    if (emitsProgress) {
      onNativeProgress(mapOf("progress" to value.toDouble()))
    }
  }

  // endregion
  // region Gestures

  internal fun canStartDrag(dx: Float, downX: Float): Boolean {
    if (!gestureEnabled) return false
    if (isOpen || phase == Phase.SETTLING) return true
    val opens = if (side == DrawerSide.LEFT) dx > 0 else dx < 0
    if (!opens) return false
    if (edgeWidthDp < 0) return true
    val edge = edgeWidthDp * density
    return if (side == DrawerSide.LEFT) downX <= edge else downX >= width - edge
  }

  internal fun beginDrag() {
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    raiseAboveKeyboardIfNeeded()
    phase = Phase.DRAGGING
    dragStartTravel = DrawerMotion.travelForProgress(progress, slideDistance, width.toFloat())
    show()
  }

  internal fun drag(travel: Float) {
    if (phase != Phase.DRAGGING) return
    val direction = if (side == DrawerSide.LEFT) 1 else -1
    progress = DrawerMotion.progressForTravel(
      dragStartTravel + travel * direction, slideDistance, width.toFloat()
    )
    render(progress)
    report(progress)
  }

  /** [velocity] is in pixels per second. */
  internal fun endDrag(velocity: Float) {
    if (phase != Phase.DRAGGING) return
    val direction = if (side == DrawerSide.LEFT) 1 else -1
    val speed = velocity * direction / max(slideDistance, 1f)
    changeState(DrawerMotion.shouldOpen(progress, speed), speed)
  }

  internal fun close() {
    if (isOpen && phase != Phase.DRAGGING) {
      changeState(false)
    }
  }

  /** A change that started here and that JavaScript has to hear about. */
  private fun changeState(open: Boolean, velocity: Float = currentVelocity) {
    val changed = open != isOpen
    settle(open, velocity)
    if (changed) {
      eventCount += 1
      onNativeStateChange(mapOf("open" to open, "eventCount" to eventCount))
    }
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
    drag.handle(event) || super.onInterceptTouchEvent(event)

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    // A new touch has been through onInterceptTouchEvent already.
    if (event.actionMasked != MotionEvent.ACTION_DOWN) {
      drag.handle(event)
    }
    return true
  }

  override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
    if (disallowIntercept) {
      drag.cancel()
    }
    super.requestDisallowInterceptTouchEvent(disallowIntercept)
  }

  // endregion
  // region Over the keyboard

  private fun keyboardHeight(): Int {
    val insets = ViewCompat.getRootWindowInsets(this) ?: return 0
    val type = WindowInsetsCompat.Type.ime()
    return if (insets.isVisible(type)) insets.getInsets(type).bottom else 0
  }

  override fun dispatchApplyWindowInsets(insets: WindowInsets): WindowInsets {
    // Not from in here: this can change the windows, and Android is busy going through the views.
    post { followKeyboard() }
    return super.dispatchApplyWindowInsets(insets)
  }

  private fun followKeyboard() {
    val window = drawerWindow
    if (window != null) {
      if (!window.isTyping) {
        window.setKeyboardHeight(keyboardHeight())
      }
    } else if (isOpen || phase != Phase.RESTING) {
      // For a field behind the open drawer, like one that gets its focus back when a dialog closes.
      raiseAboveKeyboardIfNeeded()
    }
  }

  private fun raiseAboveKeyboardIfNeeded() {
    if (!overKeyboard || drawerWindow != null) return
    // The keyboard of a field in the drawer belongs above the drawer.
    if (overlay.findFocus()?.onCheckIsTextEditor() == true) return
    val keyboardHeight = keyboardHeight()
    val activity = appContext.currentActivity
    if (keyboardHeight <= 0 || activity == null) return

    super.removeView(overlay)
    val window = DrawerWindow(activity, this, overlay)
    if (window.show(keyboardHeight)) {
      drawerWindow = window
      render(progress)
      overlay.viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)
    } else {
      (overlay.parent as? android.view.ViewGroup)?.removeView(overlay)
      attachOverlay()
    }
  }

  /** A keyboard must not stay for a field that is going away. */
  private fun stopTyping() {
    val field = overlay.findFocus() ?: return
    if (field.onCheckIsTextEditor()) {
      inputMethods?.hideSoftInputFromWindow(field.windowToken, 0)
      field.clearFocus()
    }
  }

  private val inputMethods: InputMethodManager?
    get() = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager

  private fun moveOverlayInline() {
    val window = drawerWindow ?: return
    drawerWindow = null
    overlay.viewTreeObserver.removeOnGlobalFocusChangeListener(focusListener)
    window.remove()
    attachOverlay()
  }

  private fun attachOverlay() {
    super.addView(overlay, -1, generateDefaultLayoutParams())
    // React Native does not run a layout pass for this, so it happens here.
    overlay.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    )
    overlay.layout(0, 0, width, height)
  }

  private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { _, focused ->
    drawerWindow?.let {
      it.isTyping = focused?.onCheckIsTextEditor() == true
      render(progress)
    }
  }

  // endregion

  private companion object {
    /** The keyboard gets one radius from side to side, so it takes the middle of the range. */
    const val KEYBOARD_BLUR_SHARE = 0.65f
  }
}
