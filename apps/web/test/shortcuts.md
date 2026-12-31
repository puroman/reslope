# Check browser shortcuts

Use a fresh browser profile and the loopback fixture. It has synthetic data and no real sign-in.
From the repository root, after `bun install`, run the following commands.

```sh
ci-slot bun run --cwd apps/web build
E2E_CHROME=/path/to/chrome ci-slot bun test --timeout 120000 apps/web/test/ssr.test.mts apps/web/test/browser.test.mts -t 'shortcut'
ci-slot bun -e '
  import { startFixtureApi, startWeb } from "./apps/web/test/fixtures.mts";
  const stops = [], t = { after: fn => stops.unshift(fn) };
  const basePath = "/team/docs";
  const api = await startFixtureApi(t, { readerFixture: true, apiPath: basePath });
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl, basePath }));
  console.log(api.apiUrl + "/");
  process.on("SIGINT", async () => { for (const stop of stops) await stop(); process.exit(); });
'
```

1. Open the printed address. In developer tools set the cookie `reslope_session=member` at path `/` on this loopback host. Reload.
2. In the library, open **Actions for Team planning notes**, choose **Create shortcut** and cancel. Repeat, keep the generic defaults, then continue. Use the browser's installation command or bookmark the current page if installation is unavailable.
3. Open `s/q3?version=ver-prior` relative to the printed address. Verify the reader shows the older version. Use **More**, **Create shortcut**, enable customization and try a blue icon and a synthetic name. Continue, then enter that name in the browser's prompt if supported. Verify both manifest IDs and start addresses differ and the custom name is absent from both.
4. Close both windows. Open each shortcut twice, cold and warm. Expect Team planning notes and Pricing and plans respectively, without a library visit. The latter should use `ver-current`. Check the pinned state and sharing are unchanged.
5. Change the cookie to `admin` and relaunch. Expect a neutral **Switch account** screen. Clear it and expect **Sign in**. This fixture has no identity provider. Restore `member` and choose **Try again**. Verify a real login round trip separately on a test server with sign-in configured.
6. With the launch worker active, disconnect and reload. Expect a reconnect message without content. Reconnect and retry. Remove just one shortcut through the browser or OS and check that both library artifacts remain available. Remove the other shortcut, stop the fixture with Ctrl-C and discard the test profile.

Browser-specific instructions follow [Chrome](https://support.google.com/chrome/answer/15085120), [Edge](https://support.microsoft.com/en-gb/edge/install-manage-or-uninstall-apps-in-microsoft-edge), [Safari on Mac](https://support.apple.com/en-gb/104996) and [Safari on iPhone](https://support.apple.com/guide/iphone/bookmark-a-website-iph42ab2f3a7/ios).
The browser controls installation, renaming and icon selection. A successful manifest check alone cannot establish OS placement.
