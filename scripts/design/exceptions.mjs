/** The source files that may hold colors and sizes of their own, and why. Everything else takes them from the tokens.
    test/design-coverage.test.ts fails for an entry that nothing needs any more. */
export const ownLook = {
  "src/lib/template-library/**": "The templates: pages of the people who use them, each with a look of its own",
  "src/content/preview-template.html": "A start for the preview of somebody's own page",
  "website/app/shared/{previews.ts,fixtures.ts,croissant-cup.html}": "The artifacts that the demo shows, which are such pages too",
  "cli/examples/**": "An artifact as an example",
  "packages/sites/src/{starter,shares}.ts": "The first files of somebody's own site, and the bar on a shared page. They stand without the styles of the app",
  "apps/mobile/scripts/**": "Pages for developers and tests: pictures side by side, and a page that tries to break out",
  "website/public/traffic.html": "The artifact that the website shows somebody publish",
  "website/scenes/**": "The paint of the website's landscapes. The pictures come out of it",
  "scripts/design/**": "Where the tokens come from, and the rules about them",
  "packages/contracts/src/look.mjs": "The shared generator defines the base colors and sizes that the apps and server use",
  "packages/contracts/src/icons.mjs": "The drawings for browser tabs and installed shortcuts supply their own backgrounds and mark colors",
  "packages/contracts/src/browser-colors.json": "The browser and the token generator read the same colors before a page has loaded",
  "scripts/brand-assets.mjs": "The colors of the logo, which it draws",
  "packages/contracts/src/launch.ts": "The one place for the tiles on a home screen. The system wants them as plain values",
  "**/{test,checks}/**": "Tests, which break the rules on purpose",
  "**/*.test.*": "Tests, which break the rules on purpose",
};

/** The same for stylesheets. */
export const ownStyles = {
  "packages/ui/design/{tokens,tokens.min,native,window}.css": "The tokens, which scripts/design/tokens.mjs writes",
  "website/app/shared/system.css": "What the systems draw themselves, in colors of their own",
  "**/test/**": "Tests, which put loud colors behind the glass on purpose",
};
