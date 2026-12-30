import ExpoModulesCore

public final class BlurDrawerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BlurDrawer")

    OnCreate {
      // Starts listening now, so a keyboard that is already up is known when the first drawer opens.
      DispatchQueue.main.async {
        _ = KeyboardTracker.shared
      }
    }

    View(BlurDrawerView.self) {
      Events("onNativeStateChange", "onNativeTransitionEnd", "onNativeProgress")

      Prop("open") { (view: BlurDrawerView, value: Bool) in
        view.openProp = value
      }
      Prop("eventCount") { (view: BlurDrawerView, value: Int) in
        view.eventCountProp = value
      }
      Prop("side") { (view: BlurDrawerView, value: DrawerSide) in
        view.side = value
      }
      Prop("gestureEnabled") { (view: BlurDrawerView, value: Bool) in
        view.gestureEnabled = value
      }
      Prop("edgeWidth") { (view: BlurDrawerView, value: Double) in
        view.edgeWidth = value < 0 ? nil : CGFloat(value)
      }
      Prop("slideDistance") { (view: BlurDrawerView, value: Double) in
        view.slideDistanceProp = value < 0 ? nil : CGFloat(value)
      }
      // Android takes a radius. UIKit supplies its own.
      Prop("blurRadius") { (_: BlurDrawerView, _: Double) in }
      Prop("blurFalloff") { (view: BlurDrawerView, value: Double) in
        view.blurFalloff = CGFloat(value)
      }
      Prop("tintNear") { (view: BlurDrawerView, value: UIColor?) in
        view.tintNear = value ?? .clear
      }
      Prop("tintFar") { (view: BlurDrawerView, value: UIColor?) in
        view.tintFar = value ?? .clear
      }
      Prop("bottomFade") { (view: BlurDrawerView, value: Double) in
        view.bottomFade = CGFloat(value)
      }
      Prop("overKeyboard") { (view: BlurDrawerView, value: Bool) in
        view.overKeyboard = value
      }
      Prop("closeOnPressOutside") { (view: BlurDrawerView, value: Bool) in
        view.closeOnPressOutside = value
      }
      Prop("emitsProgress") { (view: BlurDrawerView, value: Bool) in
        view.emitsProgress = value
      }

      OnViewDidUpdateProps { (view: BlurDrawerView) in
        view.commitProps()
      }
    }

    View(BlurDrawerPanelView.self) {}

    View(BlurDrawerFooterView.self) {}
    View(BlurDrawerCarouselView.self) {}
  }
}

enum DrawerSide: String, Enumerable {
  case left
  case right
}

/// Holds the part of the drawer that slides. `BlurDrawerView` moves it into the overlay.
final class BlurDrawerPanelView: ExpoView {}

/// Holds the part of the drawer that stays in place and only fades.
final class BlurDrawerFooterView: ExpoView {}

/// A swipe that starts here belongs to the carousel, including at its ends.
final class BlurDrawerCarouselView: ExpoView {}
