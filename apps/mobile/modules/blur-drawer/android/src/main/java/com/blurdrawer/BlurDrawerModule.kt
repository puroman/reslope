package com.blurdrawer

import android.content.Context
import android.graphics.Color
import android.view.View
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.types.Enumerable
import expo.modules.kotlin.views.ExpoView

class BlurDrawerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BlurDrawer")

    View(BlurDrawerView::class) {
      Events("onNativeStateChange", "onNativeTransitionEnd", "onNativeProgress")

      Prop("open") { view: BlurDrawerView, value: Boolean -> view.openProp = value }
      Prop("eventCount") { view: BlurDrawerView, value: Int -> view.eventCountProp = value }
      Prop("side") { view: BlurDrawerView, value: DrawerSide -> view.side = value }
      Prop("gestureEnabled") { view: BlurDrawerView, value: Boolean -> view.gestureEnabled = value }
      Prop("edgeWidth") { view: BlurDrawerView, value: Double -> view.edgeWidthDp = value.toFloat() }
      Prop("slideDistance") { view: BlurDrawerView, value: Double -> view.slideDistanceDp = value.toFloat() }
      Prop("blurRadius") { view: BlurDrawerView, value: Double -> view.blurRadiusDp = value.toFloat() }
      Prop("blurFalloff") { view: BlurDrawerView, value: Double -> view.blurFalloff = value.toFloat() }
      Prop("tintNear") { view: BlurDrawerView, value: Color? -> view.tintNear = value?.toArgb() ?: 0 }
      Prop("tintFar") { view: BlurDrawerView, value: Color? -> view.tintFar = value?.toArgb() ?: 0 }
      Prop("bottomFade") { view: BlurDrawerView, value: Double -> view.bottomFadeDp = value.toFloat() }
      Prop("overKeyboard") { view: BlurDrawerView, value: Boolean -> view.overKeyboard = value }
      Prop("closeOnPressOutside") { view: BlurDrawerView, value: Boolean -> view.closeOnPressOutside = value }
      Prop("emitsProgress") { view: BlurDrawerView, value: Boolean -> view.emitsProgress = value }

      OnViewDidUpdateProps { view: BlurDrawerView -> view.commitProps() }
      OnViewDestroys { view: BlurDrawerView -> view.destroy() }

      GroupView<BlurDrawerView> {
        AddChildView { parent, child: View, index -> parent.addReactChild(child, index) }
        GetChildCount { parent -> parent.reactChildCount }
        GetChildViewAt { parent, index -> parent.reactChildAt(index) }
        RemoveChildViewAt { parent, index -> parent.removeReactChildAt(index) }
        RemoveChildView { parent, child: View -> parent.removeReactChild(child) }
      }
    }

    View(BlurDrawerPanelView::class) {}

    View(BlurDrawerFooterView::class) {}
    View(BlurDrawerCarouselView::class) {}
  }
}

enum class DrawerSide(val value: String) : Enumerable {
  LEFT("left"),
  RIGHT("right")
}

/** React Native lays out the children of these, so Android must not. */
abstract class BlurDrawerSlotView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit
}

/** Holds the part of the drawer that slides. [BlurDrawerView] moves it into the overlay. */
class BlurDrawerPanelView(context: Context, appContext: AppContext) : BlurDrawerSlotView(context, appContext)

/** A swipe that starts here belongs to the carousel, including at its ends. */
class BlurDrawerCarouselView(context: Context, appContext: AppContext) : BlurDrawerSlotView(context, appContext)

/** Holds the part of the drawer that stays in place and only fades. */
class BlurDrawerFooterView(context: Context, appContext: AppContext) :
  BlurDrawerSlotView(context, appContext), ReactPointerEventsView {
  /** It covers the whole panel, so touches only count for the buttons inside. */
  override val pointerEvents: PointerEvents = PointerEvents.BOX_NONE
}
