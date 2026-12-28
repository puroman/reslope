import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// What a server takes at most.
let mostBytes = 5 * 1024 * 1024, mostPixels = 16_000_000, mostEdge = 8192

/// How many pixels of a side become one: 1, 2, 4 and so on. `Photo.kt` has the same rule.
func shrink(_ width: Int, _ height: Int) -> Int {
  var by = 1
  while max(width, height) / by > mostEdge || (width / by) * (height / by) > mostPixels { by *= 2 }
  return by
}

/// The photo drawn anew, upright. Only its pixels go into the new file: no place, time or camera. Nil if it is no picture that this phone can read.
func remake(_ photo: URL) -> (bytes: Data, type: String)? {
  guard let source = CGImageSourceCreateWithURL(photo as CFURL, nil) else { return nil }
  let at = CGImageSourceGetPrimaryImageIndex(source)
  guard let about = CGImageSourceCopyPropertiesAtIndex(source, at, nil) as? [CFString: Any], let width = about[kCGImagePropertyPixelWidth] as? Int, let height = about[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0 else { return nil }
  let how: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: max(max(width, height) / shrink(width, height), 1)]
  guard let picture = CGImageSourceCreateThumbnailAtIndex(source, at, how as CFDictionary) else { return nil }
  if CGImageSourceGetType(source) as String? == UTType.png.identifier, let bytes = encode(picture, .png), bytes.count <= mostBytes { return (bytes, "image/png") }
  for quality in stride(from: 0.9, to: 0, by: -0.1) {
    guard let bytes = encode(picture, .jpeg, quality) else { return nil }
    if bytes.count <= mostBytes { return (bytes, "image/jpeg") }
  }
  return nil
}

private func encode(_ picture: CGImage, _ type: UTType, _ quality: Double = 1) -> Data? {
  let room = CGRect(x: 0, y: 0, width: picture.width, height: picture.height), alpha: CGImageAlphaInfo = type == .png ? .premultipliedLast : .noneSkipLast
  guard let space = CGColorSpace(name: CGColorSpace.sRGB), let page = CGContext(data: nil, width: picture.width, height: picture.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: alpha.rawValue) else { return nil }
  // A JPEG has nothing to see through.
  if type != .png {
    page.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    page.fill(room)
  }
  page.draw(picture, in: room)
  let bytes = NSMutableData()
  guard let drawn = page.makeImage(), let file = CGImageDestinationCreateWithData(bytes, type.identifier as CFString, 1, nil) else { return nil }
  CGImageDestinationAddImage(file, drawn, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
  return CGImageDestinationFinalize(file) ? bytes as Data : nil
}
