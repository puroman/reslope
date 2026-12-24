# Reslope phone app

The start of an app for iPhone and Android, built on Expo and React Native. It has one screen, which asks for the address of your server, and does not connect to it yet. The projects for Xcode and Gradle come next, so you cannot install the app on a phone.

From the repository root, with Bun 1.5:

```sh
bun install
bun run --cwd apps/mobile bundle
```

`bundle` writes the JavaScript for both systems to `apps/mobile/dist`. Expo's command line needs Node.js 22.13 or later, or 24.3 or later.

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
