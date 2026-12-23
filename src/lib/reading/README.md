# Reading

The rules for reading a published version outside its page: the text of one file or of the whole
artifact, page by page, and the headers of a download.

- A page starts at a locator. Source files count in bytes and extracted text in characters, and a
  page never splits a character. `next` always names the first position the page left out.
- The caller checks access before it calls, and passes in a file as `size` and `range`.

`src/lib/application/site-text.ts`, `download.ts` and `export.ts` are the callers.
`bun run check:architecture` keeps storage, sessions and HTTP out of here.
