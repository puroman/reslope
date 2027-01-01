# App icons

`Reslope.icon` is the layered glass icon for iPhone, iPad and Mac. Open it in Icon Composer, which comes with Xcode 26 and later. The square, the triangle and the circle are tinted glass over the dotted canvas of the library. A light icon is the default, and the dark one follows the system.

Each shape has one layer for its glass and one for its reflections, the files that end in `-light`. The light icon has its own, `-light-default`, where a band of the shape's color lies outside the reflection, because a white reflection would break up the edge on a white icon. Where one shape lies behind another, its edge bends along the rim in front. These bends are drawn in `1-plum`, `1-amber` and `2-bend`, because the refraction of Icon Composer tears the corners at this strength. **If you move or resize a shape, draw them again.** The `0-under` and `0-in` files are the color under the shapes and the dots seen through them.

`icon.png` is Icon Composer's export of the light icon on a full square, in sRGB. `bun scripts/brand-assets.mjs` cuts the shapes for Android out of it, and draws the other PNG files here from [identity.json](../../../packages/contracts/src/identity.json). There the shapes are flat with gaps between them, so that they stay clear in one color and at small sizes.

The Mac app is packed on macOS 15, which cannot compile a layered icon, so the compiled files are in [the desktop app](../../desktop/package/icon). After a change to `Reslope.icon`, make both again on macOS 26 with Xcode 26 or later:

```sh
out=$(mktemp -d)
xcrun actool apps/mobile/assets/Reslope.icon --compile "$out" --app-icon Reslope --platform macosx \
  --target-device mac --minimum-deployment-target 26.0 --output-partial-info-plist "$out/info.plist"
cp "$out/Assets.car" apps/desktop/package/icon/
```

`before-26.png` is for older Macs: the light icon from Icon Composer's export, 824 pixels wide in the middle of a clear picture of 1024.
