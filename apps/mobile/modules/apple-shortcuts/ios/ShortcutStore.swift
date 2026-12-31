import Foundation

/// A choice in the system pickers, never a destination or authority to open it.
public struct ShortcutRecord: Codable, Sendable {
  public let id: String
  private let label: String?
  public let icon: String?
  private static let symbols = ["reslope": "square.stack.3d.up.fill", "blue": "chart.bar.fill", "green": "leaf.fill"]

  public var title: String { label ?? "Reslope · " + id.prefix(4).uppercased() }
  public var symbol: String { icon.flatMap { Self.symbols[$0] } ?? "square.stack.3d.up.fill" }
  public var url: URL { URL(string: "dev.reslope.app:/launch/" + id)! }

  static func valid(_ key: String) -> Bool {
    key.utf8.count == 32 && key.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }

  fileprivate var valid: Bool {
    guard Self.valid(id), icon == nil || icon.flatMap({ Self.symbols[$0] }) != nil else { return false }
    guard let label else { return true }
    return !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && label.count <= 80 && label.utf8.count <= 1024
      && !label.unicodeScalars.contains { $0.properties.isBidiControl || $0.properties.generalCategory == .control || CharacterSet.newlines.contains($0) }
  }

  fileprivate init(id: String, label: String?, icon: String?) {
    self.id = id
    self.label = label
    self.icon = icon
  }
}

/// One writer (the app's serial module queue), atomic snapshots for the extension.
public struct ShortcutStore: Sendable {
  private let root: URL
  private var file: URL { root.appendingPathComponent("choices.json") }

  init(root: URL) { self.root = root.appendingPathComponent("ReslopeShortcuts", isDirectory: true) }

  #if os(iOS)
  public static var current: ShortcutStore? {
    let info = Bundle.main.infoDictionary
    let files = FileManager.default
    if let group = info?["ExpoShareIntoAppGroupId"] as? String {
      guard group == "group.dev.reslope.app" else { return nil }
      return files.containerURL(forSecurityApplicationGroupIdentifier: group).map(ShortcutStore.init)
    }
    guard info?["ReslopeShortcuts"] as? String == "action" else { return nil }
    return files.urls(for: .applicationSupportDirectory, in: .userDomainMask).first.map(ShortcutStore.init)
  }
  #endif

  private func read() throws -> [ShortcutRecord] {
    do {
      return try JSONDecoder().decode([ShortcutRecord].self, from: Data(contentsOf: file)).filter(\.valid)
    } catch CocoaError.fileReadNoSuchFile {
      return []
    }
  }

  public func all() -> [ShortcutRecord] { (try? read()) ?? [] }

  private func update(_ transform: (inout [ShortcutRecord]) -> Void) -> Bool {
    do {
      var items = try read()
      transform(&items)
      try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
      var options: Data.WritingOptions = [.atomic]
      #if os(iOS)
      var directory = root, values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      options.insert(.completeFileProtection)
      #endif
      try JSONEncoder().encode(items).write(to: file, options: options)
      return true
    } catch {
      return false
    }
  }

  func register(_ key: String, title: String?, icon: String?) -> Bool {
    let record = ShortcutRecord(id: key, label: title, icon: icon)
    guard record.valid else { return false }
    return update { items in
      items.removeAll { $0.id == key }
      items.insert(record, at: 0)
    }
  }

  func remove(_ key: String) -> Bool {
    guard ShortcutRecord.valid(key) else { return false }
    return update { $0.removeAll { $0.id == key } }
  }

  // Keep App Intent identifiers usable for reauthentication. Never recreate a removed choice.
  func hideNames(_ keys: [String]) -> Bool {
    guard keys.allSatisfy(ShortcutRecord.valid) else { return false }
    let affected = Set(keys)
    return update { items in
      for i in items.indices where affected.contains(items[i].id) {
        items[i] = ShortcutRecord(id: items[i].id, label: nil, icon: nil)
      }
    }
  }
}
