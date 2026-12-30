package com.blurdrawer

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.IBinder
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.WindowManager.LayoutParams
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.annotation.RequiresApi
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.uimanager.JSTouchDispatcher
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.UIManagerHelper

/** A window above the keyboard that holds the overlay while the drawer opens over the keyboard. */
internal class DrawerWindow(
  private val activity: Activity,
  private val drawer: BlurDrawerView,
  private val overlay: DrawerOverlay
) {
  private val root = DrawerWindowRoot(drawer.context, drawer)
  private val params = panelParams().apply {
    width = LayoutParams.MATCH_PARENT
    height = LayoutParams.MATCH_PARENT
  }
  private var frost: KeyboardFrost? = null

  /** The root itself says it is attached only a frame after `addView`, which is too late here. */
  private var isAdded = false

  /**
   * Whether someone types in the drawer itself. Only a window with focus gets a keyboard, and
   * Android puts that keyboard over the window.
   */
  var isTyping = false
    set(value) {
      if (field == value) return
      field = value
      if (setFlag(LayoutParams.FLAG_NOT_FOCUSABLE, !value) && isAdded) {
        activity.windowManager.updateViewLayout(root, params)
      }
    }

  /** Takes the overlay, which must have no parent. Returns false when there is no window to join. */
  fun show(keyboardHeight: Int): Boolean {
    val token = activity.window?.decorView?.windowToken ?: return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && activity.windowManager.isCrossWindowBlurEnabled) {
      frost = KeyboardFrost(activity, token, keyboardHeight).also { it.show() }
    }
    params.token = token
    setFlag(LayoutParams.FLAG_NOT_TOUCHABLE, !overlay.acceptsTouches)
    root.addView(overlay)
    activity.windowManager.addView(root, params)
    isAdded = true
    return true
  }

  fun updateTouchable() {
    if (setFlag(LayoutParams.FLAG_NOT_TOUCHABLE, !overlay.acceptsTouches) && isAdded) {
      activity.windowManager.updateViewLayout(root, params)
    }
  }

  fun setKeyboardHeight(height: Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      frost?.setHeight(height)
    }
  }

  fun setKeyboardBlur(radius: Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      frost?.setRadius(if (isTyping) 0 else radius)
    }
  }

  fun remove() {
    root.removeAllViews()
    if (isAdded) {
      isAdded = false
      activity.windowManager.removeViewImmediate(root)
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      frost?.dismiss()
    }
    frost = null
  }

  fun requestLayout() = root.requestLayout()

  private fun setFlag(flag: Int, on: Boolean): Boolean {
    val flags = if (on) params.flags or flag else params.flags and flag.inv()
    val changed = flags != params.flags
    params.flags = flags
    return changed
  }
}

/** Not focusable, so the keyboard keeps its text field and Android puts the window over it. */
private fun panelParams() = LayoutParams().apply {
  type = LayoutParams.TYPE_APPLICATION_PANEL
  format = PixelFormat.TRANSLUCENT
  flags = LayoutParams.FLAG_NOT_FOCUSABLE or
    LayoutParams.FLAG_LAYOUT_IN_SCREEN or
    LayoutParams.FLAG_LAYOUT_NO_LIMITS or
    LayoutParams.FLAG_HARDWARE_ACCELERATED
  // For when the window does get the focus: the keyboard that is open stays open.
  softInputMode = LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or LayoutParams.SOFT_INPUT_ADJUST_NOTHING
  windowAnimations = 0
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
    layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
  }
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
    fitInsetsTypes = 0
  }
}

/**
 * Blurs the keyboard. It belongs to another app, so the only way to blur it is a window over it with
 * a background blur. Android gives a window one radius, so this blur is even from side to side.
 */
@RequiresApi(Build.VERSION_CODES.S)
private class KeyboardFrost(activity: Activity, token: IBinder, height: Int) {
  private val dialog = Dialog(activity, android.R.style.Theme_Translucent_NoTitleBar)

  init {
    dialog.setCancelable(false)
    dialog.window?.apply {
      val base = panelParams()
      attributes = attributes.apply {
        type = base.type
        format = base.format
        flags = flags or base.flags or LayoutParams.FLAG_NOT_TOUCHABLE
        windowAnimations = 0
        layoutInDisplayCutoutMode = base.layoutInDisplayCutoutMode
        fitInsetsTypes = 0
        this.token = token
        width = LayoutParams.MATCH_PARENT
        this.height = height
        gravity = Gravity.BOTTOM
      }
      setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    }
  }

  fun show() = dialog.show()

  fun dismiss() = dialog.dismiss()

  fun setRadius(radius: Int) {
    dialog.window?.setBackgroundBlurRadius(radius)
  }

  fun setHeight(height: Int) {
    dialog.window?.let {
      if (it.attributes.height != height) {
        it.setLayout(LayoutParams.MATCH_PARENT, height)
      }
    }
  }
}

/** The top view of the window. No React Native root is above it, so it sends its own touches. */
@OptIn(UnstableReactNativeAPI::class)
@SuppressLint("ViewConstructor")
private class DrawerWindowRoot(context: Context, private val drawer: BlurDrawerView) : ViewGroup(context), RootView {
  private val reactContext = context as ReactContext
  private val touchDispatcher = JSTouchDispatcher(this)
  private val drag = DrawerDrag(this, drawer) { event -> onChildStartedNativeGesture(null, event) }
  private val location = IntArray(2)

  private val eventDispatcher
    get() = UIManagerHelper.getEventDispatcherForReactTag(reactContext, drawer.id)

  // The back button comes here instead of to the app while this window has the focus.

  private val backCallback: Any? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) OnBackInvokedCallback { drawer.close() } else null

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      findOnBackInvokedDispatcher()?.registerOnBackInvokedCallback(
        OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback as OnBackInvokedCallback
      )
    }
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      findOnBackInvokedDispatcher()?.unregisterOnBackInvokedCallback(backCallback as OnBackInvokedCallback)
    }
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_BACK) {
      if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
        drawer.close()
      }
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    drawer.getLocationInWindow(location)
    for (index in 0 until childCount) {
      getChildAt(index).layout(
        location[0], location[1], location[0] + drawer.width, location[1] + drawer.height
      )
    }
  }

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    sendToJavaScript(event)
    return drag.handle(event)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    // A new touch has been through onInterceptTouchEvent already.
    if (event.actionMasked != MotionEvent.ACTION_DOWN) {
      sendToJavaScript(event)
      drag.handle(event)
    }
    return true
  }

  override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
    // Touches still have to come by here for JavaScript, so the claim only stops the drag.
    if (disallowIntercept) {
      drag.cancel()
    }
  }

  private fun sendToJavaScript(event: MotionEvent) {
    if (!drag.isDragging) {
      eventDispatcher?.let { touchDispatcher.handleTouchEvent(event, it, reactContext) }
    }
  }

  override fun onChildStartedNativeGesture(childView: View?, ev: MotionEvent) {
    eventDispatcher?.let { touchDispatcher.onChildStartedNativeGesture(ev, it, reactContext) }
  }

  override fun onChildEndedNativeGesture(childView: View, ev: MotionEvent) {
    eventDispatcher?.let { touchDispatcher.onChildEndedNativeGesture(ev, it) }
  }

  override fun handleException(t: Throwable) {
    reactContext.handleException(RuntimeException(t))
  }
}
