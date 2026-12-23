# Submission

Turns what someone sends into the files of one version: pasted HTML, a page, a document, a
folder or a ZIP. It finds the page to open first and the title, and refuses what cannot be shown.

`normalizeUpload` takes everything that arrives in one request. `resolveUploadTarget` takes
the paths of a finished upload, whose files are already stored.

Limits and the mount path come from `src/lib/upload.ts`. `bun run check:architecture` checks that
this module reads no settings, storage or requests.
