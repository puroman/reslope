# Viewing

This module turns one version of an artifact into what a reader's browser receives. The caller has
already decided that the reader may see that version. `src/lib/preview-access.ts` asks
`src/lib/access` and hands over the version, its files and the settings.

- `files.ts` picks the file behind a path and builds the response: headers, ranges and refusals.
- `page.ts` holds the sandbox policy and everything added to an HTML page before it is sent.
- `navigation.ts` runs inside the page and passes link clicks to the reader.
- `package-links.ts` and `package-directory.ts` serve uploaded folders and archives.
- `still.ts` strips a page down to a picture of itself for thumbnails.
- `keys.ts` seals and opens the access key that travels in a page's address.

Every path goes through `safeRelativePath`, and every response carries the sandbox policy, refusals
included. The module does no I/O of its own: `npm run check:architecture` rejects the database,
storage, sessions, settings, `Request` and `Response` here.
