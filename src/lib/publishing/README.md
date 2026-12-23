# Publishing

`publish` is the one way a new version reaches a site: creation, upload, edit, replacement,
fork and rollback. It stages the files, commits one revision, removes the staged files if the
commit did not happen, and starts follow-up work only after it did.

- Pass `expectedVersionId` to refuse the commit when someone else published first. Without it
  the last writer wins, and the earlier version stays in the history.
- After a failed commit, `isCommitted` decides whether the files go. If that check fails too,
  the files stay for the orphan sweep: a leftover tree is cheaper than a live version without files.
- An upload session owns its staged files. A keyed retry commits the same tree, so those
  callers omit `staged`, and discarding the session removes the files.

`operations.ts` keeps one row per Idempotency-Key. An attempt holds the operation for five minutes, and
the row is completed in the transaction that publishes. An attempt that lost its lease can therefore
not publish, and a repeated request gets the saved answer.

The module imports nothing outside this directory. Callers in `src/lib/sites.ts` pass in
storage, the database transaction and the indexer. `bun run check:architecture` checks this.
