import UIKit

/// Everything that is drawn over the app: the blur, the tint, the sliding panel and the footer.
/// It can sit inside the app's own view or in a window above the keyboard.
final class DrawerOverlay: UIView {
  let blurView = ProgressiveBlurView()
  let tintGradient = GradientView()
  let panelHost = PassthroughView()
  let footerHost = PassthroughView()

  var side: DrawerSide = .left {
    didSet {
      blurView.side = side
      tintGradient.side = side
    }
  }
  var slideDistance: CGFloat = 0
  /// The height over which the panel fades out at the bottom, so a list does not show through the
  /// footer.
  var bottomFade: CGFloat = 0 {
    didSet {
      if bottomFade != oldValue {
        updateBottomFade()
      }
    }
  }
  /// When false the panel fades without sliding, for people who turned on Reduce Motion.
  var slides = true
  /// True while touches belong to the drawer. While it closes they go to the app again.
  var acceptsTouches = false
  var onEscape: (() -> Bool)?

  /// An invisible layer that runs the same spring as everything else. Its position on screen is the
  /// progress of the drawer, which is how a finger can catch it halfway.
  private let clock = CALayer()
  private static let clockScale: CGFloat = 1000
  private static let animationKey = "blurDrawer.spring"

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isHidden = true
    layer.addSublayer(clock)
    for view in [blurView, tintGradient, panelHost, footerHost] {
      view.frame = bounds
      view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      addSubview(view)
    }
    render(0)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    return acceptsTouches ? super.hitTest(point, with: event) : nil
  }

  override func accessibilityPerformEscape() -> Bool {
    return onEscape?() ?? false
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateBottomFade()
  }

  private func updateBottomFade() {
    guard bottomFade > 0, bounds.height > 0 else {
      panelHost.layer.mask = nil
      return
    }
    let mask = (panelHost.layer.mask as? CAGradientLayer) ?? CAGradientLayer()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    mask.frame = panelHost.bounds
    mask.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
    mask.locations = [0, NSNumber(value: Double(max(0, 1 - bottomFade / bounds.height))), 1]
    panelHost.layer.mask = mask
    CATransaction.commit()
  }

  // MARK: - Progress

  /// The progress that is on screen right now, also in the middle of an animation.
  var presentedProgress: CGFloat {
    return (clock.presentation() ?? clock).position.x / Self.clockScale
  }

  func render(_ progress: CGFloat) {
    let shown = min(max(progress, 0), 1)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    clock.position.x = progress * Self.clockScale
    blurView.setAmount(shown)
    tintGradient.layer.opacity = Float(shown)
    panelHost.layer.opacity = Float(shown)
    footerHost.layer.opacity = Float(shown)
    panelHost.layer.transform = CATransform3DMakeTranslation(panelOffset(progress), 0, 0)
    CATransaction.commit()
  }

  /// Runs the spring in the render server, so a busy main thread cannot make it stutter.
  /// `velocity` is in progress per second.
  func spring(from start: CGFloat, to end: CGFloat, velocity: CGFloat, completion: @escaping (Bool) -> Void) {
    render(end)

    let distance = end - start
    let initialVelocity = abs(distance) > 0.0001 ? velocity / distance : 0
    let makeAnimation = { (keyPath: String, from: CGFloat, to: CGFloat) -> CASpringAnimation in
      let animation = CASpringAnimation(keyPath: keyPath)
      animation.mass = 1
      animation.stiffness = DrawerMotion.stiffness
      animation.damping = DrawerMotion.damping
      animation.initialVelocity = initialVelocity
      animation.fromValue = from
      animation.toValue = to
      animation.duration = animation.settlingDuration
      if #available(iOS 15.0, *) {
        animation.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
      }
      return animation
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)

    let clockAnimation = makeAnimation("position.x", start * Self.clockScale, end * Self.clockScale)
    clockAnimation.delegate = AnimationEnd(completion)
    clock.add(clockAnimation, forKey: Self.animationKey)

    let fadeFrom = min(max(start, 0), 1)
    let fadeTo = min(max(end, 0), 1)
    for layer in [tintGradient.layer, panelHost.layer, footerHost.layer] {
      layer.add(makeAnimation("opacity", fadeFrom, fadeTo), forKey: Self.animationKey)
    }
    panelHost.layer.add(
      makeAnimation("transform.translation.x", panelOffset(start), panelOffset(end)),
      forKey: Self.animationKey + ".slide"
    )
    blurView.setAmount(start)

    CATransaction.commit()
  }

  func stopAnimations() {
    clock.removeAnimation(forKey: Self.animationKey)
    for layer in [tintGradient.layer, panelHost.layer, footerHost.layer] {
      layer.removeAnimation(forKey: Self.animationKey)
    }
    panelHost.layer.removeAnimation(forKey: Self.animationKey + ".slide")
  }

  private func panelOffset(_ progress: CGFloat) -> CGFloat {
    guard slides else {
      return 0
    }
    let offset = (progress - 1) * slideDistance
    return side == .left ? offset : -offset
  }
}

/// Lets touches through where it has no content.
final class PassthroughView: UIView {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }
}

final class GradientView: UIView {
  override class var layerClass: AnyClass {
    return CAGradientLayer.self
  }

  var near: UIColor = .clear {
    didSet { updateColors() }
  }
  var far: UIColor = .clear {
    didSet { updateColors() }
  }
  var side: DrawerSide = .left {
    didSet { updateColors() }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    updateColors()
  }

  private func updateColors() {
    guard let gradient = layer as? CAGradientLayer else {
      return
    }
    let nearColor = near.resolvedColor(with: traitCollection).cgColor
    let farColor = far.resolvedColor(with: traitCollection).cgColor
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradient.startPoint = CGPoint(x: 0, y: 0.5)
    gradient.endPoint = CGPoint(x: 1, y: 0.5)
    gradient.colors = side == .left ? [nearColor, farColor] : [farColor, nearColor]
    CATransaction.commit()
  }
}

private final class AnimationEnd: NSObject, CAAnimationDelegate {
  private let completion: (Bool) -> Void

  init(_ completion: @escaping (Bool) -> Void) {
    self.completion = completion
  }

  func animationDidStop(_ animation: CAAnimation, finished: Bool) {
    completion(finished)
  }
}
