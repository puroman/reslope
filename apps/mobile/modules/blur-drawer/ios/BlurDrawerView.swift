import ExpoModulesCore
import UIKit
#if canImport(BlurDrawerObjC)
import BlurDrawerObjC
#endif

/// The app's content with a drawer over it. It owns the gestures and the state. JavaScript only says
/// "open" or "close" and hears where the drawer went.
final class BlurDrawerView: ExpoView {
  let onNativeStateChange = EventDispatcher()
  let onNativeTransitionEnd = EventDispatcher()
  let onNativeProgress = EventDispatcher()

  // MARK: Props

  var openProp = false
  var eventCountProp = 0
  var side: DrawerSide = .left
  var gestureEnabled = true
  /// How far from the side an opening drag may start. `nil` is anywhere.
  var edgeWidth: CGFloat?
  var slideDistanceProp: CGFloat?
  var blurFalloff: CGFloat = 0.2
  var tintNear: UIColor = .clear
  var tintFar: UIColor = .clear
  var overKeyboard = true
  var closeOnPressOutside = true
  var emitsProgress = false
  var bottomFade: CGFloat = 0

  // MARK: State

  private enum Phase {
    case resting
    case dragging
    case settling
  }

  private var phase: Phase = .resting
  private var isOpen = false
  private var progress: CGFloat = 0
  private var hasCommittedProps = false
  /// Counts the changes that started here, so an older `open` prop on its way cannot undo them.
  private var eventCount = 0
  private var dragStartTravel: CGFloat = 0
  private var springID = 0
  private var springStart = (offset: CGFloat(0), velocity: CGFloat(0), time: CFTimeInterval(0))
  private var displayLink: CADisplayLink?

  private let contentHost = UIView()
  private let overlay = DrawerOverlay()
  /// The keyboard's window, while the overlay is in it.
  private weak var keyboardWindow: UIWindow?
  private var isRaised = false
  private var raisedTouchHandler: UIGestureRecognizer?

  private lazy var openPan = DrawerPanGestureRecognizer(target: self, action: #selector(handlePan))
  private lazy var closePan = DrawerPanGestureRecognizer(target: self, action: #selector(handlePan))
  private lazy var outsideTap = UITapGestureRecognizer(target: self, action: #selector(handleOutsideTap))
  private lazy var gestureRules = DrawerGestureRules(drawer: self)

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    contentHost.frame = bounds
    addSubview(contentHost)
    addSubview(overlay)

    for pan in [openPan, closePan] {
      pan.maximumNumberOfTouches = 1
      pan.delegate = gestureRules
    }
    outsideTap.delegate = gestureRules
    addGestureRecognizer(openPan)
    overlay.addGestureRecognizer(closePan)
    overlay.addGestureRecognizer(outsideTap)
    overlay.onEscape = { [weak self] in
      self?.close() ?? false
    }

    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(keyboardWillAppear), name: KeyboardTracker.willAppear, object: nil)
    center.addObserver(self, selector: #selector(keyboardDidHide), name: KeyboardTracker.didHide, object: nil)
    center.addObserver(
      self, selector: #selector(textEditingBegan), name: UITextField.textDidBeginEditingNotification, object: nil)
    center.addObserver(
      self, selector: #selector(textEditingBegan), name: UITextView.textDidBeginEditingNotification, object: nil)
    center.addObserver(
      self, selector: #selector(accessibilityChanged), name: UIAccessibility.reduceMotionStatusDidChangeNotification,
      object: nil)
  }

  deinit {
    displayLink?.invalidate()
  }

  // MARK: - Children

  override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    if childComponentView is BlurDrawerPanelView {
      overlay.panelHost.addSubview(childComponentView)
    } else if childComponentView is BlurDrawerFooterView {
      overlay.footerHost.addSubview(childComponentView)
    } else {
      contentHost.insertSubview(childComponentView, at: min(index, contentHost.subviews.count))
    }
  }

  override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    childComponentView.removeFromSuperview()
  }

  // MARK: - Layout

  override func layoutSubviews() {
    super.layoutSubviews()
    contentHost.frame = bounds
    placeOverlay()
    overlay.slideDistance = slideDistance
    if phase == .resting {
      overlay.render(progress)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      // The screen went away. Nothing may stay behind above the keyboard.
      moveOverlayInline()
      if phase != .resting {
        rest(at: isOpen ? 1 : 0)
      }
    }
  }

  private var slideDistance: CGFloat {
    return slideDistanceProp ?? DrawerMotion.defaultSlideDistance(width: bounds.width)
  }

  private func placeOverlay() {
    var frame = bounds
    if isRaised, let window, let keyboardWindow {
      let onScreen = convert(bounds, to: window.screen.coordinateSpace)
      frame = keyboardWindow.convert(onScreen, from: keyboardWindow.screen.coordinateSpace)
    }
    if overlay.frame != frame {
      overlay.frame = frame
    }
  }

  // MARK: - Props

  func commitProps() {
    overlay.side = side
    overlay.slideDistance = slideDistance
    overlay.slides = !UIAccessibility.isReduceMotionEnabled
    overlay.bottomFade = bottomFade
    overlay.tintGradient.near = tintNear
    overlay.tintGradient.far = tintFar
    overlay.blurView.falloff = blurFalloff
    openPan.isEnabled = gestureEnabled
    closePan.isEnabled = gestureEnabled
    outsideTap.isEnabled = closeOnPressOutside

    if !hasCommittedProps {
      hasCommittedProps = true
      if openProp {
        isOpen = true
        rest(at: 1)
      }
      return
    }
    guard eventCountProp >= eventCount, openProp != isOpen else {
      return
    }
    if phase == .dragging {
      // JavaScript wins over the finger.
      openPan.cancel()
      closePan.cancel()
    }
    settle(open: openProp)
  }

  // MARK: - Moving

  private var currentProgress: CGFloat {
    return phase == .settling ? overlay.presentedProgress : progress
  }

  /// In progress per second.
  private var currentVelocity: CGFloat {
    guard phase == .settling else {
      return 0
    }
    return DrawerMotion.springVelocity(
      offset: springStart.offset, velocity: springStart.velocity,
      time: CGFloat(CACurrentMediaTime() - springStart.time))
  }

  /// Runs the spring from wherever the drawer is. Without a `velocity` it keeps the one it has.
  private func settle(open: Bool, velocity: CGFloat? = nil) {
    let start = currentProgress
    let velocity = velocity ?? currentVelocity
    // One transaction for all of it. Core Animation could otherwise draw a frame between the new
    // end state and the start of the spring, which shows as a flash.
    CATransaction.begin()
    defer { CATransaction.commit() }
    if open {
      raiseAboveKeyboardIfNeeded()
    } else {
      // A keyboard must not stay for a field that is going away.
      overlay.endEditing(true)
    }
    isOpen = open
    runSpring(from: start, velocity: velocity)
  }

  private func runSpring(from start: CGFloat, velocity: CGFloat) {
    let open = isOpen
    let end: CGFloat = open ? 1 : 0
    overlay.stopAnimations()
    progress = end

    springID += 1
    let id = springID
    guard abs(start - end) > 0.0005 || abs(velocity) > 0.01 else {
      rest(at: end)
      onNativeTransitionEnd(["open": open])
      return
    }

    phase = .settling
    springStart = (offset: start - end, velocity: velocity, time: CACurrentMediaTime())
    show()
    startDisplayLinkIfNeeded()
    overlay.spring(from: start, to: end, velocity: velocity) { [weak self] _ in
      guard let self, self.springID == id, self.phase == .settling else {
        return
      }
      self.rest(at: end)
      self.onNativeTransitionEnd(["open": open])
      if open {
        UIAccessibility.post(notification: .screenChanged, argument: self.overlay.panelHost)
      }
    }
  }

  private func rest(at value: CGFloat) {
    CATransaction.begin()
    defer { CATransaction.commit() }
    springID += 1
    phase = .resting
    progress = value
    stopDisplayLink()
    overlay.stopAnimations()
    overlay.render(value)
    show()
    report(value)
    if value <= 0 || !KeyboardTracker.shared.isVisible {
      moveOverlayInline()
    }
  }

  /// Matches visibility, touches and accessibility to the state.
  private func show() {
    let visible = isOpen || progress > 0 || phase != .resting
    overlay.isHidden = !visible
    overlay.acceptsTouches = isOpen
    overlay.accessibilityViewIsModal = isOpen
    contentHost.accessibilityElementsHidden = isOpen
  }

  // MARK: - Gestures

  @objc private func handlePan(_ pan: UIPanGestureRecognizer) {
    let direction: CGFloat = side == .left ? 1 : -1
    let slide = max(slideDistance, 1)

    switch pan.state {
    case .began:
      beginDrag(in: pan.view)
      // The way to recognition is not part of the drag. Counting it would make the drawer jump.
      pan.setTranslation(.zero, in: nil)

    case .changed:
      guard phase == .dragging else {
        return
      }
      let travel = dragStartTravel + pan.translation(in: nil).x * direction
      progress = DrawerMotion.progress(forTravel: travel, slide: slide, dimension: bounds.width)
      overlay.render(progress)
      report(progress)

    case .ended:
      guard phase == .dragging else {
        return
      }
      endDrag(velocity: pan.velocity(in: nil).x * direction / slide)

    case .cancelled, .failed:
      guard phase == .dragging else {
        return
      }
      endDrag(velocity: 0)

    default:
      break
    }
  }

  private func beginDrag(in view: UIView?) {
    if let view {
      BLDTouchHandler.cancelTouches(above: view)
    }
    let start = currentProgress
    CATransaction.begin()
    defer { CATransaction.commit() }
    springID += 1
    overlay.stopAnimations()
    stopDisplayLink()
    raiseAboveKeyboardIfNeeded()
    phase = .dragging
    progress = start
    dragStartTravel = DrawerMotion.travel(
      forProgress: start, slide: max(slideDistance, 1), dimension: bounds.width)
    overlay.render(start)
    show()
  }

  private func endDrag(velocity: CGFloat) {
    let open = DrawerMotion.shouldOpen(progress: progress, velocity: velocity)
    changeState(to: open, velocity: velocity)
  }

  @objc private func handleOutsideTap(_ tap: UITapGestureRecognizer) {
    _ = close()
  }

  private func close() -> Bool {
    guard isOpen, phase != .dragging else {
      return false
    }
    changeState(to: false)
    return true
  }

  /// A change that started here and that JavaScript has to hear about.
  private func changeState(to open: Bool, velocity: CGFloat? = nil) {
    let changed = open != isOpen
    settle(open: open, velocity: velocity)
    if changed {
      eventCount += 1
      onNativeStateChange(["open": open, "eventCount": eventCount])
    }
  }

  fileprivate var isInFlight: Bool {
    return phase == .settling
  }

  fileprivate func allowsStart(of pan: UIPanGestureRecognizer) -> Bool {
    guard gestureEnabled, phase != .dragging else {
      return false
    }
    let translation = pan.translation(in: nil)
    // A very fast flick can get here before it has any translation.
    let direction = translation == .zero ? pan.velocity(in: nil) : translation
    guard abs(direction.x) > abs(direction.y) else {
      return false
    }
    if pan === closePan || isInFlight {
      return true
    }
    guard side == .left ? direction.x > 0 : direction.x < 0 else {
      return false
    }
    guard let edgeWidth else {
      return true
    }
    let start = pan.location(in: self).x - pan.translation(in: self).x
    return side == .left ? start <= edgeWidth : start >= bounds.width - edgeWidth
  }

  fileprivate func isOutsideContent(_ view: UIView?) -> Bool {
    return view === overlay
  }

  /// While the drawer is open its touches belong to the recognizers of the overlay.
  fileprivate func receivesTouches(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    return gestureRecognizer === openPan ? !isOpen : isOpen
  }

  // MARK: - Progress events

  private func report(_ value: CGFloat) {
    if emitsProgress {
      onNativeProgress(["progress": Double(value)])
    }
  }

  private func startDisplayLinkIfNeeded() {
    guard displayLink == nil else {
      return
    }
    let link = CADisplayLink(target: DisplayLinkTarget(self), selector: #selector(DisplayLinkTarget.tick))
    if #available(iOS 15.0, *) {
      link.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
    }
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  private func stopDisplayLink() {
    displayLink?.invalidate()
    displayLink = nil
  }

  fileprivate func displayLinkTick() {
    guard phase == .settling else {
      stopDisplayLink()
      return
    }
    let value = overlay.presentedProgress
    overlay.blurView.setAmount(value)
    report(value)
  }

  // MARK: - Over the keyboard

  private func raiseAboveKeyboardIfNeeded() {
    guard overKeyboard, !isRaised, window != nil, let target = KeyboardTracker.shared.visibleKeyboardWindow,
      // The keyboard of a field in the drawer belongs above the drawer.
      !overlay.containsFirstResponder
    else {
      return
    }
    keyboardWindow = target
    isRaised = true
    moveOverlay(to: target)
    // No React Native root is above the overlay in this window, so it sends its own touches.
    raisedTouchHandler = BLDTouchHandler.attach(to: overlay, offset: convert(CGPoint.zero, to: nil))
  }

  private func moveOverlayInline() {
    guard isRaised else {
      return
    }
    if let raisedTouchHandler {
      BLDTouchHandler.detach(raisedTouchHandler, from: overlay)
    }
    raisedTouchHandler = nil
    keyboardWindow = nil
    isRaised = false
    moveOverlay(to: self)
  }

  /// Takes the overlay to another window without anything to see, also in the middle of a spring.
  private func moveOverlay(to parent: UIView) {
    let shown = currentProgress
    let velocity = currentVelocity
    let wasHidden = overlay.isHidden

    CATransaction.begin()
    defer { CATransaction.commit() }
    overlay.stopAnimations()
    // UIKit leaves out glass that enters a window while it cannot be seen, and never adds it later.
    // Nothing of this gets drawn, because the transaction ends with the right values.
    overlay.isHidden = false
    overlay.render(1)
    parent.addSubview(overlay)
    placeOverlay()
    overlay.layoutIfNeeded()
    overlay.render(shown)
    overlay.isHidden = wasHidden

    if phase == .settling {
      // A window change ends all animations.
      runSpring(from: shown, velocity: velocity)
    }
  }

  @objc private func keyboardWillAppear() {
    // For a field behind the open drawer, like one that gets its focus back when an alert closes.
    guard isOpen || phase != .resting else {
      return
    }
    // UIKit sends this from inside the animation of the keyboard.
    UIView.performWithoutAnimation {
      raiseAboveKeyboardIfNeeded()
    }
  }

  @objc private func keyboardDidHide() {
    // The keyboard's window is about to be hidden, and the overlay with it.
    moveOverlayInline()
  }

  @objc private func textEditingBegan(_ notification: Notification) {
    guard isRaised, let field = notification.object as? UIView, field.isDescendant(of: overlay) else {
      return
    }
    // Someone types in the drawer itself. Its keyboard has to be on top of it, and UIKit does not
    // type into the keyboard's own window. This waits until the field is done getting the focus.
    DispatchQueue.main.async { [weak self, weak field] in
      guard let self, let field, self.isRaised, field.isFirstResponder else {
        return
      }
      self.keepEditing(field) {
        self.moveOverlayInline()
      }
    }
  }

  /// A window change takes the focus from a field. This gives it back, and does not let the field's
  /// delegate see it: React Native would call `onBlur`, and many apps close their search on that.
  private func keepEditing(_ field: UIView, during change: () -> Void) {
    let textField = field as? UITextField
    let textView = field as? UITextView
    let textFieldDelegate = textField?.delegate
    let textViewDelegate = textView?.delegate
    textField?.delegate = nil
    textView?.delegate = nil
    change()
    field.becomeFirstResponder()
    textField?.delegate = textFieldDelegate
    textView?.delegate = textViewDelegate
  }

  @objc private func accessibilityChanged() {
    overlay.slides = !UIAccessibility.isReduceMotionEnabled
    if phase == .resting {
      overlay.render(progress)
    }
  }
}

// MARK: - Helpers

extension UIView {
  fileprivate var containsFirstResponder: Bool {
    return isFirstResponder || subviews.contains { $0.containsFirstResponder }
  }
}

/// `CADisplayLink` keeps its target alive, so it gets this instead of the view.
private final class DisplayLinkTarget: NSObject {
  private weak var drawer: BlurDrawerView?

  init(_ drawer: BlurDrawerView) {
    self.drawer = drawer
  }

  @objc func tick(_ link: CADisplayLink) {
    guard let drawer else {
      link.invalidate()
      return
    }
    drawer.displayLinkTick()
  }
}

final class DrawerPanGestureRecognizer: UIPanGestureRecognizer {
  func cancel() {
    if isEnabled {
      isEnabled = false
      isEnabled = true
    }
  }
}

/// Decides between the drawer and the other gestures on the screen.
private final class DrawerGestureRules: NSObject, UIGestureRecognizerDelegate {
  private weak var drawer: BlurDrawerView?

  init(drawer: BlurDrawerView) {
    self.drawer = drawer
  }

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let pan = gestureRecognizer as? UIPanGestureRecognizer else {
      return true
    }
    return drawer?.allowsStart(of: pan) ?? false
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if gestureRecognizer is UITapGestureRecognizer {
      return drawer?.isOutsideContent(touch.view) ?? false
    }
    guard drawer?.receivesTouches(gestureRecognizer) == true else { return false }
    // Decide at touch-down. A swipe past the last account must not turn into a drawer drag.
    var target = touch.view
    while let view = target, view !== gestureRecognizer.view {
      if view is BlurDrawerCarouselView || view is UISlider { return false }
      target = view.superview
    }
    return true
  }

  /// The drawer waits for these.
  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRequireFailureOf other: UIGestureRecognizer
  ) -> Bool {
    guard gestureRecognizer is DrawerPanGestureRecognizer else {
      return false
    }
    if Self.isBackSwipe(other) {
      return true
    }
    guard let scrollView = Self.sidewaysScrollView(of: other) else {
      return false
    }
    return canScroll(scrollView, for: gestureRecognizer)
  }

  /// These wait for the drawer.
  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy other: UIGestureRecognizer
  ) -> Bool {
    guard gestureRecognizer is DrawerPanGestureRecognizer,
      let scrollView = Self.sidewaysScrollView(of: other)
    else {
      return false
    }
    return !canScroll(scrollView, for: gestureRecognizer)
  }

  /// True when the scroll view still has content in the direction that moves the drawer.
  private func canScroll(_ scrollView: UIScrollView, for gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let drawer else {
      return false
    }
    let insets = scrollView.adjustedContentInset
    let start = -insets.left
    let end = scrollView.contentSize.width + insets.right - scrollView.bounds.width
    let x = scrollView.contentOffset.x
    let opens = gestureRecognizer.view === drawer
    // Opening a left drawer drags right, which is the way back to the start of a scroll view.
    let towardsStart = (drawer.side == .left) == opens
    return towardsStart ? x > start + 0.5 : x < end - 0.5
  }

  private static func sidewaysScrollView(of recognizer: UIGestureRecognizer) -> UIScrollView? {
    guard let scrollView = recognizer.view as? UIScrollView,
      recognizer === scrollView.panGestureRecognizer,
      scrollView.isScrollEnabled
    else {
      return nil
    }
    let insets = scrollView.adjustedContentInset
    let width = scrollView.contentSize.width + insets.left + insets.right
    return width > scrollView.bounds.width + 1 ? scrollView : nil
  }

  private static func isBackSwipe(_ recognizer: UIGestureRecognizer) -> Bool {
    if recognizer is UIScreenEdgePanGestureRecognizer {
      return true
    }
    var responder: UIResponder? = recognizer.view
    while let current = responder {
      if let controller = current as? UINavigationController {
        if recognizer === controller.interactivePopGestureRecognizer {
          return true
        }
        if #available(iOS 26.0, *), recognizer === controller.interactiveContentPopGestureRecognizer {
          return true
        }
        return false
      }
      responder = current.next
    }
    return false
  }
}
