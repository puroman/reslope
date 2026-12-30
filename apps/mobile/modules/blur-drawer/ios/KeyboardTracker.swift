import UIKit

/// Knows whether the keyboard is on screen. UIKit only tells about changes, so this listens from
/// the start of the app.
final class KeyboardTracker {
  static let shared = KeyboardTracker()
  /// Posted as soon as the keyboard is coming up and its window is there.
  static let willAppear = Notification.Name("BlurDrawerKeyboardWillAppear")
  static let didHide = Notification.Name("BlurDrawerKeyboardDidHide")

  private(set) var isVisible = false

  /// The window UIKit draws the keyboard in. No window of the app can go above it: UIKit caps their
  /// level just below, and from iOS 26 the keyboard can have a scene of its own. Views that must
  /// cover the keyboard have to be added to this window.
  private weak var keyboardWindow: UIWindow?

  private init() {
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(frameWillChange), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    center.addObserver(
      self, selector: #selector(frameWillChange), name: UIResponder.keyboardWillShowNotification, object: nil)
    center.addObserver(
      self, selector: #selector(frameWillChange), name: UIResponder.keyboardDidShowNotification, object: nil)
    center.addObserver(
      self, selector: #selector(keyboardDidHide), name: UIResponder.keyboardDidHideNotification, object: nil)
    center.addObserver(
      self, selector: #selector(windowDidBecomeVisible), name: UIWindow.didBecomeVisibleNotification, object: nil)
  }

  /// The window to add a view to that has to cover the keyboard, while the keyboard is on screen.
  var visibleKeyboardWindow: UIWindow? {
    guard isVisible, let keyboardWindow, !keyboardWindow.isHidden, keyboardWindow.windowScene != nil else {
      return nil
    }
    return keyboardWindow
  }

  @objc private func windowDidBecomeVisible(_ notification: Notification) {
    if let window = notification.object as? UIWindow,
      NSStringFromClass(type(of: window)).contains("KeyboardWindow") {
      keyboardWindow = window
    }
  }

  @objc private func frameWillChange(_ notification: Notification) {
    guard let frame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else {
      return
    }
    let screen = (notification.object as? UIScreen) ?? UIScreen.main
    if frame.height > 0 && frame.minY < screen.bounds.height - 1 {
      isVisible = true
      if visibleKeyboardWindow != nil {
        NotificationCenter.default.post(name: Self.willAppear, object: nil)
      }
    }
  }

  @objc private func keyboardDidHide() {
    isVisible = false
    NotificationCenter.default.post(name: Self.didHide, object: nil)
  }
}
