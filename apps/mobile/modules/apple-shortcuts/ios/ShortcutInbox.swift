import Foundation

/// The intent can run before Expo creates the module. Keep only the latest request
/// in this process and use notifications solely to wake an already running shell.
public final class ShortcutInbox: @unchecked Sendable {
  public static let shared = ShortcutInbox()
  static let wake = Notification.Name("dev.reslope.app.shortcut")
  private let lock = NSLock()
  private var pending: String?

  public func open(_ key: String) {
    guard ShortcutRecord.valid(key) else { return }
    lock.withLock { pending = key }
    NotificationCenter.default.post(name: Self.wake, object: nil)
  }

  func consume() -> String? {
    lock.withLock {
      defer { pending = nil }
      return pending
    }
  }
}
