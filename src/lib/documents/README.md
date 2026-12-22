# Documents

A PDF, Word or PowerPoint file is published as an ordinary artifact: an `index.html`, the original,
and for an Office file `preview.pdf`. This module recognises such files and makes the other two.
`src/lib/convert.ts` brings the conversion service and the settings.

- `formats.ts` recognises a document by name and by its first bytes.
- `convert.ts` queues for the converter and adds the preview. Any failure leaves a page that offers
  the original, so publishing never depends on the converter.
- `pages.ts` writes the viewer, the download page and the poster shown in cards. A stored viewer
  page is rebuilt from its `doc-config` record each time it is served.
- `viewer.ts` runs inside the viewer page and draws the PDF with PDF.js.
