# App icons

`Reslope.icon` is the layered glass icon for iPhone, iPad and Mac. Open it in Icon Composer, which comes with Xcode 26 and later. It has four layers: the dotted canvas of the library, the square, the triangle and the circle. The shapes overlap, and the glass shows what is behind. The dots are flat, and none lies under a shape, where it would look like dirt in the glass. A light icon is the default, and the dark one follows the system.

`bun scripts/brand-assets.mjs` draws the PNG files here from [identity.json](../../../packages/contracts/src/identity.json). There the shapes have gaps between them, so that they stay clear without glass and at small sizes.

The Mac app is packed on macOS 15, which cannot compile a layered icon, so the compiled files are in [the desktop app](../../desktop/package/icon). After a change to `Reslope.icon`, make both again on macOS 26 with Xcode 26 or later:

```sh
out=$(mktemp -d)
xcrun actool apps/mobile/assets/Reslope.icon --compile "$out" --app-icon Reslope --platform macosx \
  --target-device mac --minimum-deployment-target 26.0 --output-partial-info-plist "$out/info.plist"
cp "$out/Assets.car" apps/desktop/package/icon/
```

`before-26.png` is for older Macs: the light icon from Icon Composer's export, 824 pixels wide in the middle of a clear picture of 1024.
