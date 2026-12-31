import Foundation

let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
defer { try? FileManager.default.removeItem(at: root) }
let store = ShortcutStore(root: root)
let a = String(repeating: "0123456789abcdef", count: 2), b = String(repeating: "b", count: 32)
let inbox = ShortcutInbox.shared

for bad in ["", a.uppercased(), a + "\n", "../" + b, String(a.dropFirst()), a + "0"] {
  precondition(!store.register(bad, title: nil, icon: nil))
  precondition(!store.remove(bad))
  inbox.open(bad)
  precondition(inbox.consume() == nil)
}
for bad in ["", "  ", "new\nline", "\u{202e}abc", String(repeating: "a", count: 81)] {
  precondition(!store.register(a, title: bad, icon: nil))
}
precondition(!store.register(a, title: nil, icon: "file:///private"))
precondition(store.register(a, title: nil, icon: nil))
precondition(store.register(b, title: "Δ • 12", icon: "blue"))
let reader = ShortcutStore(root: root)
let records = reader.all()
precondition(records.map(\.id) == [b, a])
precondition(records[0].title == "Δ • 12" && records[0].symbol == "chart.bar.fill")
precondition(records[1].title == "Reslope · 0123")
precondition(records[1].url.absoluteString == "dev.reslope.app:/launch/" + a)
precondition(!store.hideNames(["bad-key", b]))
precondition(store.hideNames([a]) && reader.all().first?.title == "Δ • 12")
precondition(store.hideNames([b]) && reader.all().first?.icon == nil)
precondition(reader.all().map(\.title) == ["Reslope · BBBB", "Reslope · 0123"])
precondition(store.remove(a) && store.remove(a))
precondition(store.hideNames([a]))
precondition(reader.all().map(\.id) == [b])
precondition(store.register(b, title: nil, icon: "green"))
precondition(reader.all().first?.symbol == "leaf.fill")
precondition(store.register(b, title: nil, icon: "reslope"))
precondition(reader.all().first?.symbol == records[1].symbol)
let file = root.appendingPathComponent("ReslopeShortcuts/choices.json")
try Data(#"[{"id":"../private","label":"Stale"},{"id":"0123456789abcdef0123456789abcdef","icon":"https://example.invalid"}]"#.utf8).write(to: file)
precondition(reader.all().isEmpty)
try Data("unreadable".utf8).write(to: file)
precondition(reader.all().isEmpty && !store.register(a, title: nil, icon: nil))

inbox.open(a)
precondition(inbox.consume() == a && inbox.consume() == nil)
var wakes = 0
let token = NotificationCenter.default.addObserver(forName: ShortcutInbox.wake, object: nil, queue: nil) { _ in wakes += 1 }
inbox.open(a)
inbox.open(b)
precondition(wakes == 2 && inbox.consume() == b && inbox.consume() == nil)
NotificationCenter.default.removeObserver(token)
print("Shortcut store and launch handoff passed")
