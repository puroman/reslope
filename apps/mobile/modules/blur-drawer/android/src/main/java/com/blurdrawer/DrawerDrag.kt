package com.blurdrawer

import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import kotlin.math.abs

/** Finds the sideways drag in the touches of [host] and hands it to the drawer. */
internal class DrawerDrag(
  private val host: ViewGroup,
  private val drawer: BlurDrawerView,
  /** Tells React Native that the touch is a drag now, so no button under the finger fires. */
  private val onStart: (MotionEvent) -> Unit
) {
  private enum class State { IDLE, WATCHING, DRAGGING, IGNORING }

  private val touchSlop = ViewConfiguration.get(host.context).scaledTouchSlop
  private var state = State.IDLE
  private var pointerId = 0
  private var downX = 0f
  private var downY = 0f
  private var lastX = 0f
  private var travel = 0f
  private var velocityTracker: VelocityTracker? = null

  val isDragging: Boolean
    get() = state == State.DRAGGING

  /** Returns true when the drag has taken over the touch. */
  fun handle(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      velocityTracker?.recycle()
      velocityTracker = VelocityTracker.obtain()
    }
    velocityTracker?.addMovement(event)

    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        pointerId = event.getPointerId(0)
        downX = event.x
        downY = event.y
        state = State.WATCHING
      }

      MotionEvent.ACTION_POINTER_DOWN ->
        if (state == State.WATCHING) {
          state = State.IGNORING
        }

      MotionEvent.ACTION_MOVE -> {
        val index = event.findPointerIndex(pointerId)
        if (index >= 0) {
          move(event, event.getX(index), event.getY(index))
        }
      }

      MotionEvent.ACTION_POINTER_UP ->
        if (state == State.DRAGGING && event.getPointerId(event.actionIndex) == pointerId) {
          // The finger that dragged is gone. The one that stays takes over from here.
          val next = if (event.actionIndex == 0) 1 else 0
          pointerId = event.getPointerId(next)
          lastX = event.getX(next)
        }

      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        val wasDragging = state == State.DRAGGING
        if (wasDragging) {
          val released = event.actionMasked == MotionEvent.ACTION_UP
          drawer.endDrag(if (released) velocity() else 0f)
        }
        reset()
        return wasDragging
      }
    }
    return state == State.DRAGGING
  }

  /** Another view has claimed the touch, or JavaScript has moved the drawer. */
  fun cancel() {
    if (state != State.IDLE) {
      state = State.IGNORING
    }
  }

  private fun move(event: MotionEvent, x: Float, y: Float) {
    when (state) {
      State.WATCHING -> {
        val dx = x - downX
        val dy = y - downY
        if (abs(dy) > touchSlop && abs(dy) >= abs(dx)) {
          state = State.IGNORING
        } else if (abs(dx) > touchSlop && abs(dx) > abs(dy)) {
          if (!drawer.canStartDrag(dx, downX) || canChildScroll(host, dx, downX, downY)) {
            state = State.IGNORING
            return
          }
          state = State.DRAGGING
          // The way to recognition is not part of the drag. Counting it would make the drawer jump.
          lastX = x
          travel = 0f
          onStart(event)
          host.parent?.requestDisallowInterceptTouchEvent(true)
          drawer.beginDrag()
        }
      }

      State.DRAGGING -> {
        travel += x - lastX
        lastX = x
        drawer.drag(travel)
      }

      else -> Unit
    }
  }

  private fun velocity(): Float {
    val tracker = velocityTracker ?: return 0f
    tracker.computeCurrentVelocity(1000, ViewConfiguration.get(host.context).scaledMaximumFlingVelocity.toFloat())
    return tracker.getXVelocity(pointerId)
  }

  private fun reset() {
    state = State.IDLE
    velocityTracker?.recycle()
    velocityTracker = null
  }

  /** The initial touch decides which view owns the drag, even when the carousel has no next page. */
  private fun canChildScroll(view: View, dx: Float, x: Float, y: Float): Boolean {
    if (view is BlurDrawerCarouselView) return true
    if (view is ViewGroup) {
      if (view is DrawerOverlay && !view.acceptsTouches) {
        return false
      }
      for (index in view.childCount - 1 downTo 0) {
        val child = view.getChildAt(index)
        if (child.visibility != View.VISIBLE) {
          continue
        }
        val childX = x + view.scrollX - child.left - child.translationX
        val childY = y + view.scrollY - child.top - child.translationY
        if (childX >= 0 && childX < child.width && childY >= 0 && childY < child.height &&
          canChildScroll(child, dx, childX, childY)
        ) {
          return true
        }
      }
    }
    return view !== host && view.canScrollHorizontally(if (dx > 0) -1 else 1)
  }
}
