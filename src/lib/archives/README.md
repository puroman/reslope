# Archives

Archives come from strangers. This module decides whether one can be opened, and it never
touches the disk, the network or the database.

- `zip.ts` unpacks a ZIP in memory for websites and for text search in Office files. It
  checks limits while inflating, and every checksum.
- `reader-output.ts` reads the entries that the native reader (`scripts/archive/reader.c`)
  sends for packages. `src/lib/package-processing.ts` runs that reader in its own process.
- `tree.ts` holds the rules for both: limits, one name per file, no file that is also a
  folder, UTF-8 names, and no system files such as `__MACOSX`.

Every refusal is a `BadRequestError` that says what to change, so a background job does not
retry it. Callers check each path with `safeRelativePath` or `packagePath`.
`npm run check:architecture` checks the imports.
