# Apple artifact shortcuts

## Wiring the native build

The local pod autolinks through Expo. Add `"./modules/apple-shortcuts/app.plugin.cjs"` **before** `"./plugins/share.cjs"` in the mobile Expo plugins and set `ios.supportsTablet` to true. The app target compiles the entity and [Open Artifact action](https://developer.apple.com/documentation/appintents/openintent) for iOS and iPadOS 16.4 and later. This needs no additional signing capability. Without the plugin the bridge reports unavailable.

To include the [configurable widget](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget) on iOS and iPadOS 17 and later, replace that plugin entry with

```json
["./modules/apple-shortcuts/app.plugin.cjs", { "widget": true }]
```

This explicitly adds the ReslopeWidget extension, bundle ID `dev.reslope.app.widget`. For a device, provision it on the same team as the app with the [existing App Group](https://developer.apple.com/documentation/xcode/configuring-app-groups) `group.dev.reslope.app`. Supply the team via `ios.appleTeamId` or Xcode. The plugin declares the extension to EAS and checks the host's existing share extension group. It cannot check the team's profiles. Use the action alone until those are ready. Regenerate the disposable iOS project with a clean Expo prebuild when switching modes. Rebuild the native app after changing plugins. Expo Go cannot add targets.

## Contract with the shell

- Import from [index.ts](index.ts). Check `appleShortcutsAvailable()` and `appleWidgetAvailable()` separately.
- On confirmation persist a never-reused random 32-character lowercase hex key mapped securely to the exact account, instance, mount and immutable artifact ID. Call `await registerAppleShortcut({ key })`. Omit title and icon by default. Only include approved display text (up to 80 characters, 1024 UTF-8 bytes, no controls or line breaks) and a chosen preset (`reslope`, `blue`, `green`). A second registration replaces both fields. Generic titles use `Reslope · 71A0` with the first four uppercase hex digits of the key, newest first. A true result means selectable in Shortcuts. Home Screen placement and its icon remain the user's choice in [Shortcuts](https://support.apple.com/en-lamr/guide/shortcuts/apd735880972/ios).
- Subscribe during shell startup before rendering the feed. Call `const stop = onAppleShortcut(drain)`, then `drain()` immediately and on activation. In `drain`, take `consumeAppleShortcut()` once. If non-null, use the same launch handler as for `dev.reslope.app:/launch/<key>`. Call `stop()` at teardown. Pending intents survive Expo startup in process memory, with the newest taking precedence. The action requires local device authentication. [Widget taps](https://developer.apple.com/documentation/widgetkit/linking-to-specific-app-scenes-from-your-widget-or-live-activity) use that URL directly, including on cold launch.
- A key grants no access. Resolve only the exact local mapping and revalidate before showing content. Never derive a server or user from a label. On removal invalidate the secure mapping even if `await removeAppleShortcut(key)` fails, then retry native cleanup. Registration failure needs rollback or a retry. Removal clears the picker and requests widget reload. System caches, Home Screen icons and user-created shortcuts remain under OS control.
- Keep private destinations out of the shared container. On logout or loss of access, overwrite approved metadata with generic registration where retry is allowed, or remove the choice. Cached system labels may briefly persist. WidgetKit can also display widgets on a paired Mac. The extension never fetches or renders an artifact. The app writes only protected, backup-excluded JSON and the widget reads the latest valid choices. App Intents and SwiftUI use Apple's localized string resources outside the JS runtime.

## Reproducible checks

From this directory with workspace dependencies installed, run `ci-slot bun test --isolate ./test`. With Swift installed, run the Foundation checks in an isolated directory.

```sh
ci-slot sh -ec '
  out=$(mktemp -d /var/tmp/job.XXXXXXXX)
  trap "rm -rf $out" EXIT
  swiftc -j 2 ios/ShortcutStore.swift ios/ShortcutInbox.swift test/main.swift -o "$out/check"
  "$out/check"
'
```

The plugin tests use Expo's bundled Xcode project, the real share plugin and two prebuild passes. [Device acceptance](test/DEVICE.md) requires the integrated shell, an Apple build and actual OS interactions.
