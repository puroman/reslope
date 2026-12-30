# Reslope developer site

Serve the contents of `public/` at the domain root. There is no build step.
Open [index.html](public/index.html) directly for an offline preview. The font,
illustrations and scripts are local. The examples use fictional data and keep
edits in memory until the page reloads.

- Keep `#main`, `#demo`, `#agents`, `#start` and the [sample report](public/traffic.html)
  reachable. Check the shell commands against [the main guide](../README.md).
- The copied link is always `https://reslope.dev/llms.txt`. Serve [the guide](public/llms.txt)
  as plain text. It introduces the workflow on the visitor’s own server.
- [examples.js](public/examples.js) pairs each headline with four example slugs.
  Each slug has an SVG symbol in the HTML with two views. Keep the first set in
  sync with the static buttons for visitors who disable JavaScript. Bundle
  [the Inter license](public/inter-license.txt) with the font.
- If cached styles or scripts would break the page, change their version in
  the HTML. The 1200 × 630 social image uses the default fan and headline.

## Check the page

From the repository root, install dependencies with Bun 1.5 and run the browser check.

```sh
bun install --frozen-lockfile
E2E_CHROME=/path/to/chrome bun website/check.mjs
```

Set `CAPTURES` to an existing directory to save full-page PNG files. The check
visits the local page at four widths, exercises all eight sets, edits and undoes
every example, checks the report filters and tries both clipboard paths.
It fails on page errors, missing or remote assets and horizontal overflow.

For a manual pass, wait eight seconds on the first word, then six seconds per
set. Hover or focus a cover to hold it. Press the word or next arrow to advance
and stop rotation. Use Play to resume. With reduced motion enabled, the page
starts paused. Open a cover, change it, navigate with the arrow keys, then
press Escape. Check that focus returns to the cover and the edit survives
a trip around the sets. On a phone, try the report filter and both copy buttons.
