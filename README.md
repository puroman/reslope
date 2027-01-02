<p align="center">
  <a href="https://reslope.dev">
    <img src="./public/icon.png" width="80" height="80" alt="Reslope logo" />
  </a>
</p>

<h1 align="center">Reslope</h1>

<p align="center">The open-source, self-hosted alternative to Claude Artifacts — for any AI agent.</p>

<p align="center">
  <a href="https://github.com/puroman/reslope/releases/latest"><strong>Download</strong></a> ·
  <a href="https://reslope.dev">Website</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="./cli/README.md">CLI</a> ·
  <a href="./CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <a href="https://reslope.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/hero-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="./.github/readme/hero-light.webp" />
      <img src="./.github/readme/hero-light.webp" width="100%" alt="ChatGPT uploading and sharing The Croissant Cup workout app to Reslope, appearing shared in the desktop library, and running fullscreen edge-to-edge on iPhone" />
    </picture>
  </a>
</p>

Publish interactive apps, pages, reports, decks, and documents from **ChatGPT, Claude, Codex, Cursor, or any MCP, CLI, or HTTP agent** — not just Claude. Every artifact keeps one permanent link with version history, comments (including pins on web pages and images), saved data, and granular sharing.

**Open source, self-hosted, and yours to keep.** Run Reslope on your own server or computer, own your files and data, and switch AI clients or models anytime without losing what you built.

- **Works with any AI agent** — Connect via [MCP](./docs/MCP.md), the [CLI](./cli/README.md), or HTTP (`/for-agents.md`). Start an app in one client and revise it in another without losing history or feedback.
- **Self-hosted & you own your data** — MIT-licensed, runs on your own PostgreSQL and storage, with full export anytime and zero vendor lock-in.
- **Real interactive apps, not throwaway previews** — Persist shared state in [Artifact Data](./docs/ARTIFACT-DATA.md), schedule refreshes with [live connectors](./docs/LIVE-ARTIFACTS.md), and mark [official versions](./docs/OFFICIAL-VERSIONS.md).
- **Share & review together** — Share privately with teammates or via link, leave [anchored comments](./docs/COMMENTS.md), and let an agent read feedback and publish the next version at the same address.
- **Desktop, web & mobile** — Use Reslope in the browser, on macOS and Linux, or open shared apps fullscreen edge-to-edge on your phone.

## Install

### CLI and MCP server

With Node.js 22.12+ and an existing Reslope instance, run the [CLI](./cli/README.md) without a checkout.
Replace the address with your server's base URL.

```sh
npx reslope --help
npx reslope login --base https://reslope.example.com
npx reslope mcp
```

For a permanent command, run `npm i -g reslope` and use `reslope` directly.
The last command starts a stdio relay for an MCP client. See [Claude, Cursor, Codex and ChatGPT setup](./docs/MCP.md)
for token configuration and remote HTTP access.

### Desktop app

[Download the latest release](https://github.com/puroman/reslope/releases/latest) for macOS (Apple silicon) or Linux (`.deb` for Debian 12+ and Ubuntu 22.04+). See [desktop app setup](./apps/desktop/README.md) to run from source or connect a server.

### Self-host

Requires Linux, Git, Make, [Bun](https://bun.com/docs/installation) 1.5, Docker 24+ and Docker Compose 2.24+. This starts PostgreSQL, the API, the web app and Caddy on port 4300.

```sh
git clone https://github.com/puroman/reslope.git &&
cd reslope &&
install -m 600 .env.example .env &&
make doctor && make build && make up
```

Open [http://127.0.0.1:4300](http://127.0.0.1:4300) and drop in [the sample report](./website/public/traffic.html). **Keep the trial on loopback:** before going online, set `RESLOPE_PUBLIC_URL`, enable HTTPS and configure OIDC. See [single-server setup](./SELFHOST.md) or [production setup](./DEPLOY.md).

### Phone

The iOS and Android apps are in development and not released yet. See [Reslope on your phone](./docs/PHONE.md).

### Connect an agent

Connect Claude, ChatGPT, Codex, Cursor, or any other agent over [MCP](./docs/MCP.md), the [CLI](./cli/README.md) or HTTP (`/for-agents.md`). Or try the [offline bike report example](./cli/examples/README.md) with `bun cli/examples/bikes.mjs`.

## Screenshots

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./.github/readme/showcase-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./.github/readme/showcase-light.webp" />
    <img src="./.github/readme/showcase-light.webp" width="100%" alt="Reslope reader with anchored comments next to the share dialog" />
  </picture>
</p>

## Documentation

[All docs](./docs/README.md) · [Comments](./docs/COMMENTS.md) · [Official versions](./docs/OFFICIAL-VERSIONS.md) · [Access & permissions](./docs/RBAC.md) · [Artifact data](./docs/ARTIFACT-DATA.md) · [Live artifacts](./docs/LIVE-ARTIFACTS.md) · [HTTP API](./docs/API.md) · [Benchmarks](./docs/BENCHMARKS.md)

## Contributing

[![Check on main](https://github.com/puroman/reslope/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/puroman/reslope/actions/workflows/check.yml?query=branch%3Amain)

- Start with the [contributor quickstart](./CONTRIBUTING.md#quickstart-for-contributors). Coding agents should also read [AGENTS.md](./AGENTS.md).
- [Good first issues](https://github.com/puroman/reslope/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and [good second issues](https://github.com/puroman/reslope/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+second+issue%22) are reserved for outside contributors.
- Browse [help wanted](https://github.com/puroman/reslope/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) and read the [issue rules](docs/ISSUES.md). [Discussions](https://github.com/puroman/reslope/discussions) are coming soon.
- Report security issues privately via [SECURITY.md](./SECURITY.md).

## License

Reslope is licensed under the [MIT License](./LICENSE). See [OPEN_SOURCE.md](./OPEN_SOURCE.md) for third-party credits and [NOTICE](./NOTICE) for attribution.
