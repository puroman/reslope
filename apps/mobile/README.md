# Reslope phone app

The start of an app for iPhone and Android, built on Expo and React Native. It has one screen, which asks for the address of your server, and does not connect to it yet. It runs in an iOS simulator and an Android emulator. There is no build for a phone yet.

From the repository root, with Bun 1.5:

```sh
bun install
bun run --cwd apps/mobile bundle
```

`bundle` writes the JavaScript for both systems to `apps/mobile/dist`. Expo's command line needs Node.js 22.13 or later, or 24.3 or later.

## Run it on a simulator or an emulator

Both builds first write the Xcode or Gradle project from `app.json`. The `ios` and `android` folders are not in Git: change `app.json`, not the files in them. If you added a native package, or a change does not come through, delete the folder and build again.

For iOS you need a Mac with Apple silicon, Xcode and CocoaPods (tried with Xcode 27.2 and CocoaPods 1.17), and a simulator that is running:

```sh
bun run --cwd apps/mobile build:ios -derivedDataPath ios/DerivedData
xcrun simctl install booted apps/mobile/ios/DerivedData/Build/Products/Debug-iphonesimulator/Reslope.app
```

For Android you need JDK 17, with `JAVA_HOME` set to it, the Android SDK, with `ANDROID_HOME` set to it and its `platform-tools` on your `PATH`, and an emulator that is running. The last option builds for ARM64 only, which emulators on Apple silicon use. On an Intel or AMD computer write `x86_64`. Without the option you get every processor, which takes longer:

```sh
bun run --cwd apps/mobile build:android -PreactNativeArchitectures=arm64-v8a
adb install apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081
```

These are debug builds, which read their JavaScript from Expo's server. Start it, then open Reslope on the device:

```sh
bun run --cwd apps/mobile start
```

## How it fits the repository

- **Colors, sizes and shadows** come from [`native.css`](../../packages/ui/design/native.css), which `bun scripts/design/tokens.mjs` writes together with the web's tokens. [Uniwind](https://docs.uniwind.dev) turns Tailwind classes into native styles. Light and dark follow the phone.
- **Shared code** such as [`packages/connections`](../../packages/connections) is read from its TypeScript source, without a build step.
- **Text** goes through `t("English")` from [`src/i18n.ts`](src/i18n.ts), the same translator as on the web.
- **Versions** of React Native and its libraries are the ones Expo names for its SDK, not the newest on npm. `bun run --cwd apps/mobile expo install --check` compares them.

## Checks

```sh
bun run --cwd apps/mobile typecheck
bun run --cwd apps/mobile test
bun run lint
```

The tests draw a screen with React Native's web version, so they check what it says and does, not how it looks on a phone. The theme test compiles the real stylesheet for both systems.
