# Storage

Callers choose a reader, publisher, upload writer, download signer or cleanup service in
`index.ts`. Comment images, thumbnails and data snapshots each have their own operations.

The rules in `rules/` take their object store and settings from the caller. They check paths,
apply limits and decide which keys belong to a version. The architecture check keeps the
filesystem, S3 client, database and environment out of these rules.

- A version owns `sites/<site>/<version>/` and its optional export under `downloads/`.
- A site's data snapshots live in `sites/<site>/_data/`. Only a site purge can remove the
  entire directory. Version cleanup skips it.
- A picture or document of a hosted site owns `site-media/<site>/<media>/`, with the original
  and its smaller versions. A site purge removes them all.
- S3 history can resolve a file through the content index. Files without an index entry
  still open from the version tree. The history worker uses the same bucket operations
  under `content/<site>/` for blobs and packs.

Disk writes finish a stream in a staging directory before renaming the file. S3 completes
or aborts the multipart upload. A failed batch waits for outstanding writes before cleanup.
