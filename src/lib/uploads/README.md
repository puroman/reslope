# Uploads

An upload is a tree of files on its way to becoming one version. The web app, CLI, MCP and
upload links all send files into the same upload, and this module decides when it can be
changed, published or removed.

- **Receipts.** A file counts once it has fully arrived. Replacing it withdraws the receipt
  first, so a commit refuses the tree (400, naming the file) until the new bytes are in.
- **Claims.** A commit claims its upload. Meanwhile a second commit, a cancel or a file gets
  409. The publication transaction checks the claim again, so files that were removed can
  never go live. A claim whose process died runs out after 45 seconds.
- **Failed commits.** Only refused content (400, or over quota) removes the upload, and never
  for a keyed request or a package. Every other failure leaves it ready for a retry.
- **Expiry.** An upload lives six hours. The orphan sweep skips its files until then.

`chunks.ts` reads the state of a file that arrives in chunks. `quota.ts` refuses a version that
an owner has no room for. `orphans.ts` is the orphan sweep: it removes stored files that no
version, open upload or restorable site needs.

The module imports only `src/lib/errors.ts`. `src/lib/upload-session.ts`, `src/lib/quota.ts` and
`src/lib/reconcile.ts` pass in storage and the database, and `npm run check:architecture` checks this.
