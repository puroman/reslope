# Android launcher check

Expo autolinks this Android-only module in a native build. It needs no extra
permissions or intent filters. The app still builds for API 24. Pin requests
start at API 26 to avoid the legacy install broadcast. Android's
[pinning API](https://developer.android.com/reference/android/content/pm/ShortcutManager#requestPinShortcut(android.content.pm.ShortcutInfo,%20android.content.IntentSender))
returns before the user decides. A launcher can leave a disabled icon in place.

Pass only a random local key, the approved label and a raw base64 PNG (up to
1 MiB, at most 512 pixels per side). Keep the mapping locally before calling
`request`. Reuse a key only for its original target after checking access.
For an existing pin, Android can reuse the entry without prompting again.
On removal, discard the mapping even if `disable` fails.

From the repository root, run `bun test ./apps/mobile/modules/android-shortcuts/index.test.mjs`.
In a generated Android project under `apps/mobile/android`, run
`./gradlew :android-shortcuts:testDebugUnitTest`.

## System confirmation fixture

On a disposable profile, use a native debug build with the app in front.
In React Native DevTools, run this in the console. These synthetic keys
have no account or artifact binding.

```js
const pins = globalThis.expo.modules.ReslopeAndroidShortcuts
const first = "0123456789abcdef0123456789abcdef"
const second = "fedcba9876543210fedcba9876543210"
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
pins.supported()
```

1. On API 24–25 or a launcher without pin support, expect `false` and
   `"unsupported"` from a request. No icon should appear.
2. On a supported launcher, run `pins.request(first, "Fixture A", png).then(console.log)`.
   Expect `"requested"`. Cancel the launcher prompt and check the home screen
   has no new icon. Repeat and confirm. Check it appears.
3. Return to the app and repeat with `second` and `"Fixture B"`. Launch A cold
   and B warm. Inspect the incoming links in the app with a debugger.
   Each should be `dev.reslope.app:/launch/` followed by its own key.
   Neither should resolve to private content.
4. Run `pins.disable(first).then(console.log)`. Only A should stop launching.
   Request A again with the same key and check it works after approval.
   Remove both icons using the launcher.
5. Separately test two bound artifacts through the app UI. Verify the chosen
   artwork, cold and warm routing, signed-out and wrong-account handling,
   and removal after access is revoked.
