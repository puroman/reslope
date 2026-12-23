# Editing

The rules for an edit of a published site: which kind of edit a request is, whether it still
applies to the current version, and which files it changes.

- A patch, a batch or a capabilities change names the version it was made on. If the site has moved
  on, the edit does not apply and the caller answers with a conflict.
- A single-file site only ever changes its entry file. A document is replaced as a whole.

The caller, `src/lib/sites.ts`, reads and writes the files and publishes the new version through
`src/lib/publishing`. `bun run check:architecture` keeps storage and the database out of here.
