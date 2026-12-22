# Packages

A package is a folder or an archive that is published as it is, with a page that lists its
files. Preparing one can take minutes, so a background job does it. The job outlives the
request, a restart and an upgrade.

- **One worker.** A worker holds a job for 45 seconds and renews that while it works. When it
  crashes, another takes over, but only once the claim on the upload has run out too.
- **One version.** The result is stored in the transaction that publishes the version. A worker
  that lost its job cannot publish. One that takes over later finds the result and only applies
  the settings that came with it, such as tags and access.
- **Retries.** A failure of ours is tried three times, and after that by hand. A refused package
  is not tried again.

`jobs.ts` holds the queue and `archive.ts` decides which entries of an archive become files.
The callers pass in the database, the time and the archive: `src/lib/package-jobs.ts` runs the
worker, and `src/lib/package-processing.ts` unpacks and stores. `npm run check:architecture`
checks this.
