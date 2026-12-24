# Open-source projects used by Reslope

This guide groups projects by the work they support. The [package inventory](docs/npm-packages.tsv) lists the versions and declared licenses in both lockfiles, including indirect dependencies, developer tools and optional platform builds.

| Area | Projects |
| --- | --- |
| Artifact publishing | [artifact-site](https://github.com/lexmount/artifact-site) |
| Web interface | React, React DOM, React Router, Base UI, shadcn/ui, Inter, Lucide, Feather, Emoji Picker React, emoji-regex and Marked |
| API and authentication | Bun, Hono, Zod, GraphQL.js, jose and parse5 |
| Agent and terminal clients | Model Context Protocol TypeScript SDK and client, Commander.js |
| Desktop app | Electron, with Chromium and Node.js |
| Storage | PostgreSQL, node-postgres, SQLite, AWS SDK for JavaScript and Git |
| Documents | Mozilla PDF.js, Adobe CMaps, PDFium, Foxit and Liberation fonts, JBIG2, OpenJPEG and qcms |
| Images and archives | sharp, libvips, @napi-rs/canvas, Skia, libarchive and fflate |
| Hosting and document conversion | Docker, Compose, Debian, Alpine Linux, Caddy, Gotenberg, Chromium and LibreOffice |
| Optional analytics | PostHog JavaScript and Node.js clients |
| Build and quality checks | GNU Make, Bash, TypeScript, DefinitelyTyped, Vite, Vitest, Puppeteer, jsdom, fake-indexeddb, ESLint, typescript-eslint, React Hooks ESLint plugin, Stylelint, stylelint-declaration-strict-value and color-name |
| Community guidelines | Contributor Covenant |

## Where to find license terms

- [Reslope license](LICENSE) and [project notices](NOTICE) cover attribution, bundled resources and native components.
- [Native and UI notices](licenses/) include Skia, shadcn/ui and the libvips source archive index.
- The web app serves `/_web/THIRD-PARTY.txt` under its configured base path. Runtime images include `RUNTIME-NOTICES.txt`.
- The [CLI notice](cli/NOTICE) accompanies the packaged CLI and its generated `THIRD-PARTY.txt`.
- [Archive fixtures](test/fixtures/archives/README.md) have their own provenance and license.

Each project retains its own terms. A blank license field in the inventory means the package does not declare one. Regenerate the inventory after either lockfile changes with `bun scripts/package-inventory.mjs`.
