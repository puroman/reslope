// Gives a rented Mac a screen like people have. The one of GitHub's Macs is so small that the window fills it and the page has no room for its sidebar.
import CoreGraphics
import Darwin

let screen = CGMainDisplayID(), modes = CGDisplayCopyAllDisplayModes(screen, nil) as! [CGDisplayMode]
let sizes = modes.map { "\($0.width)x\($0.height)" }.joined(separator: " ")
print("The screen has \(CGDisplayBounds(screen).size) and offers \(sizes)")
guard let mode = modes.filter({ $0.width >= 1440 && $0.height >= 900 }).min(by: { $0.width * $0.height < $1.width * $1.height }) else { fatalError("No size is large enough") }
var change: CGDisplayConfigRef?
CGBeginDisplayConfiguration(&change)
CGConfigureDisplayWithDisplayMode(change, screen, mode, nil)
// Not only until this program ends.
guard CGCompleteDisplayConfiguration(change, .forSession) == .success else { fatalError("The size did not change") }
sleep(1)
print("Now it has \(CGDisplayBounds(screen).size)")
