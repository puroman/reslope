import UIKit

/// Two public system materials, with the stronger one fading towards the far edge.
final class ProgressiveBlurView: UIVisualEffectView {
  /// The share of the radius that is left at the far side, from 0 to 1.
  var falloff: CGFloat = 0.2 {
    didSet {
      if falloff != oldValue {
        rebuild()
      }
    }
  }
  var side: DrawerSide = .left {
    didSet {
      if side != oldValue {
        rebuild()
      }
    }
  }

  private var amount: CGFloat = 0
  private var systemBlurs: [SystemBlur] = []
  private var nearView: UIVisualEffectView?
  private var nearMask: CAGradientLayer?

  init() {
    super.init(effect: nil)
    isUserInteractionEnabled = false
    rebuild()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    systemBlurs.forEach { $0.stop() }
  }

  // MARK: - Amount

  func setAmount(_ value: CGFloat) {
    amount = min(max(value, 0), 1)
    systemBlurs.forEach { $0.setAmount(amount) }
  }

  private func rebuild() {
    systemBlurs.forEach { $0.stop() }
    nearView?.removeFromSuperview()
    let nearView = UIVisualEffectView()
    nearView.frame = bounds
    nearView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    contentView.addSubview(nearView)

    let gradient = CAGradientLayer()
    let near = UIColor.black.cgColor
    let far = UIColor.clear.cgColor
    gradient.colors = side == .left ? [near, near, far] : [far, near, near]
    gradient.locations = side == .left ? [0, 0.35, 1] : [0, 0.65, 1]
    gradient.startPoint = CGPoint(x: 0, y: 0.5)
    gradient.endPoint = CGPoint(x: 1, y: 0.5)
    nearView.layer.mask = gradient

    self.nearView = nearView
    nearMask = gradient
    systemBlurs = [SystemBlur(view: self, strength: falloff), SystemBlur(view: nearView, strength: 1)]
    setAmount(amount)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    nearMask?.frame = bounds
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    // Leaving a window ends the paused animators.
    if window != nil { rebuild() }
  }
}

/// Holds a system material part of the way in, which is how public API gets a weaker blur.
private final class SystemBlur {
  private let animator: UIViewPropertyAnimator
  private let strength: CGFloat

  init(view: UIVisualEffectView, strength: CGFloat) {
    self.strength = strength
    view.effect = nil
    animator = UIViewPropertyAnimator(duration: 1, curve: .linear) { [weak view] in
      view?.effect = UIBlurEffect(style: .systemUltraThinMaterial)
    }
    animator.pausesOnCompletion = true
    animator.pauseAnimation()
  }

  func setAmount(_ amount: CGFloat) {
    animator.fractionComplete = amount * strength
  }

  func stop() {
    animator.stopAnimation(true)
  }
}
