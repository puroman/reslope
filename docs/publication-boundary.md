# Which version reaches readers?

By default a committed version is available immediately to authorized readers.
`src/lib/publication-policy.ts` needs no setup, migration, worker or extra user step.

## During a write

The authorization transaction calls `commitVersion` after writing the immutable version
and current pointer. The default hook applies any requested official designation there too.
Throw to roll back the version, pointer and audit together. Do only database work here.
Keep storage I/O, external requests and model calls outside the transaction.

## During a read

- `readerSite` selects bytes and metadata for this request. Leave the stored editing
  pointer alone. Check authorization and version selection even for fixed versions.
- `externalSite` selects what an independent link shows without using the owner's private credentials.
- `allowsVersion` and `allowsRequestVersion` can withhold a version. A true result grants
  nothing. Keep tenant, identity, role, share, receipt, preview key and path checks.

## Custom publication rules

Replace the implementation in source. Preserve its types and callers. There is no runtime
plugin loader. Keep deployment behavior, storage and interfaces separate from shared changes.

These hooks alone cannot enforce a policy everywhere. Cover the viewer, version lists,
scoped preview keys, metadata, search, receipts and event streams. Run the sharing,
authorization, official version and viewer suites alongside `test/publication-policy.test.ts`,
which checks immediate publication, private access, reader selection, explicit versions
and atomic rollback.
