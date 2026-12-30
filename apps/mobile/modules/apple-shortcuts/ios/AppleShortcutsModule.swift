import Foundation
import ExpoModulesCore
import WidgetKit

public class AppleShortcutsModule: Module {
  private let writer = DispatchQueue(label: "dev.reslope.app.shortcuts")
  private var observer: NSObjectProtocol?
  private var mode: String? { Bundle.main.infoDictionary?["ReslopeShortcuts"] as? String }

  private func change(_ write: (ShortcutStore) -> Bool) -> Bool {
    guard mode != nil, let store = ShortcutStore.current, write(store) else { return false }
    if #available(iOS 17.0, *), mode == "widget" {
      WidgetCenter.shared.reloadTimelines(ofKind: "ReslopeWidget")
    }
    return true
  }

  public func definition() -> ModuleDefinition {
    Name("AppleShortcuts")
    Events("onAppleShortcut")
    OnCreate {
      self.observer = NotificationCenter.default.addObserver(forName: ShortcutInbox.wake, object: nil, queue: .main) { [weak self] _ in
        self?.sendEvent("onAppleShortcut")
      }
    }
    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
    }
    Function("available") { self.mode != nil && ShortcutStore.current != nil }
    Function("widgetAvailable") { () -> Bool in
      guard #available(iOS 17.0, *) else { return false }
      return self.mode == "widget" && ShortcutStore.current != nil
    }
    Function("consume") { ShortcutInbox.shared.consume() }
    AsyncFunction("register") { (key: String, title: String?, icon: String?) in
      self.change { $0.register(key, title: title, icon: icon) }
    }.runOnQueue(writer)
    AsyncFunction("hideNames") { (keys: [String]) in
      self.change { $0.hideNames(keys) }
    }.runOnQueue(writer)
    AsyncFunction("remove") { (key: String) in
      self.change { $0.remove(key) }
    }.runOnQueue(writer)
  }
}
