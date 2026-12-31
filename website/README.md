# reslope.dev

The site is built from this folder. It is plain files with one address each, works without a web server
and loads nothing from anywhere else, except the visit counter in [analytics.js](public/analytics.js) on reslope.dev itself.

```sh
bun install --frozen-lockfile
export E2E_CHROME=/path/to/chrome
bun run website          # makes website/dist, the folder that reslope.dev serves
bun run check:website    # all checks below
```

Open `website/dist/index.html` to look at it. A release puts the contents of `website/dist` on the `gh-pages`
branch, with `CNAME` and `.nojekyll`. For work on the page alone, `bun website/build.mts --keep-pictures` keeps the
pictures of the last build.

## What is where

- [src](src): the page. `page.tsx` has the sections, `content.ts` what is said twice, `kit.tsx` the parts and `document.tsx` the HTML around it.
- [marketing.css](../packages/ui/design/marketing.css): the look of the parts. It uses the tokens of the apps and adds its own as `--mkt-*`.
- [app](app): the web, desktop and phone apps for the frames. They are the real sources with a sample server in place of a real one.
- [pictures.mts](pictures.mts): takes every picture of the app from those frames, light and dark. It needs a font with emoji in color.
- [public](public): files that go out as they are. Agents read [llms.txt](public/llms.txt).
- [scenes](scenes): the painted slopes, and the script that painted them.
- [cloud](cloud): the page of the Cloud waitlist, with a small server of its own.

## Rules

- **Never draw the app.** Show it with `LiveApp`, which opens it on a click, or with a `Shot`. A lint rule stops SVGs,
  frames and pictures outside of the kit, and imports from the apps. Another one keeps the kit out of the apps.
- **Keep every address.** People and agents have links to them. `check.mjs` has the list, also of the anchors.
- **The headline has two lines** at every width, with every word.
- **Keep the first load under 1 MB.** The apps are several and load when somebody asks for them.
- The commands are those of [the main guide](../README.md), and the link to copy is `https://reslope.dev/llms.txt`.

## Checks

| Command | What it looks at |
| --- | --- |
| `bun website/check.mjs` | Addresses, links, first load, other servers, errors, both ways to copy, the apps, their screens and theme |
| `bun website/checks/contrast.mts` | Every text against the pixels behind it |
| `bun website/checks/headline.mts` | The two lines |
| `bun website/checks/corners.mts` | Round corners around the app, as a picture and running |
| `bun website/checks/broken.mts` | Breaks the page in many ways, and each check has to notice |
| `bun website/checks/links.mts` | Opens every link to another site. Run it before publishing: it needs the network |

They run at 320, 390, 768, 1024 and 1440 pixels, light and dark. `ONLY="390 dark"` leaves one of them, `SITE` takes
another folder, and `CAPTURES` puts pictures of the whole page into a folder.

## The Cloud waitlist

`bun website/build.mts` also makes `website/cloud/dist`. Create the table with [schema.sql](cloud/schema.sql), set
`WAITLIST_DATABASE_URL` and run `bun website/cloud/server.mjs`. It listens on 127.0.0.1, on `PORT` or 4310, behind
your own web server. Set `WAITLIST_TEST_DATABASE_URL` to an empty database to run its check:

```sh
bun website/cloud/check.integration.mjs
```
