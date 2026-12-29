# Developer site

Serve only `public/` as static files with `index.html` as the directory index.
There is no build step. Open the HTML file directly for a local preview.
Paths are relative except for the canonical URL, social metadata and external links.
The icon and social image are copies of the project's public assets.
The walkthrough uses fictional data and keeps all state in the tab.

From the repository root, after `bun install`, run
`E2E_CHROME=/path/to/chrome bun website/check.mjs` with Bun 1.5.
Set `CAPTURES` to an existing directory to save full-page screenshots.
Check the linked setup instructions against [the main guide](../README.md) when they change.
