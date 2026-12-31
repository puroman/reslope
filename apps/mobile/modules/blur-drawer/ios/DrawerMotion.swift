import UIKit

/// The numbers and formulas of the motion. `android/.../DrawerMotion.kt` holds the same ones.
enum DrawerMotion {
  /// A critically damped spring: it arrives fast and never swings past the end on its own.
  static let response: CGFloat = 0.35
  static let stiffness: CGFloat = pow(2 * .pi / response, 2)
  static let damping: CGFloat = 4 * .pi / response

  /// The velocity of the spring `time` seconds after it started at `offset` from its end.
  static func springVelocity(offset: CGFloat, velocity: CGFloat, time: CGFloat) -> CGFloat {
    let omega = 2 * .pi / response
    let push = velocity + omega * offset
    return (velocity - omega * push * time) * exp(-omega * time)
  }

  /// How far ahead, in seconds, the release speed is followed to decide where the drawer lands.
  static let projection: CGFloat = 0.12

  static let rubberBandStrength: CGFloat = 0.55

  /// The distance shown for a drag of `distance` past the end.
  static func rubberBand(_ distance: CGFloat, dimension: CGFloat) -> CGFloat {
    guard distance > 0, dimension > 0 else {
      return 0
    }
    return (1 - 1 / (distance * rubberBandStrength / dimension + 1)) * dimension
  }

  /// The drag that shows as `shown`. It lets a finger catch a stretched drawer without a jump.
  static func inverseRubberBand(_ shown: CGFloat, dimension: CGFloat) -> CGFloat {
    guard shown > 0, dimension > 0 else {
      return 0
    }
    let ratio = min(shown / dimension, 0.99)
    return dimension / rubberBandStrength * (ratio / (1 - ratio))
  }

  /// Finger travel to drawer progress. 0 is closed, 1 is open, above 1 is stretched.
  static func progress(forTravel travel: CGFloat, slide: CGFloat, dimension: CGFloat) -> CGFloat {
    guard slide > 0 else {
      return 0
    }
    if travel <= slide {
      return max(0, travel / slide)
    }
    return 1 + rubberBand(travel - slide, dimension: dimension) / slide
  }

  static func travel(forProgress progress: CGFloat, slide: CGFloat, dimension: CGFloat) -> CGFloat {
    if progress <= 1 {
      return max(0, progress) * slide
    }
    return slide + inverseRubberBand((progress - 1) * slide, dimension: dimension)
  }

  static func shouldOpen(progress: CGFloat, velocity: CGFloat) -> Bool {
    return progress + velocity * projection > 0.5
  }

  static func defaultSlideDistance(width: CGFloat) -> CGFloat {
    return min(width, 430) * 0.4
  }
}
