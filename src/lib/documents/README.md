# Documents

A document artifact contains `index.html` and the original PDF, Word or PowerPoint file.
For Office files, Reslope currently uses Gotenberg to create `preview.pdf` when conversion succeeds.
[#1121 — Support documents natively instead of converting them to PDF](https://github.com/puroman/reslope/issues/1121)
tracks native rendering of Office and other formats. This would replace the conversion step.

- `formats.ts` recognises a document by name and by its first bytes.
- `convert.ts` queues for the converter and adds the preview. Any failure leaves a page that offers
  the original, so publishing never depends on the converter.
- `pages.ts` embeds the PDF in the sandboxed preview and offers the original for download. Some browsers
  disable their PDF reader in sandboxed pages. The `__artifact_inline=1`
  request returns PDF bytes without wrapping a linked PDF again. Stored pages use their existing
  `doc-config` record, so older uploads need no migration. Cards still show a static poster.
