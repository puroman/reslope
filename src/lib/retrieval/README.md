# Retrieval

The contract at `@reslope/contracts/retrieval` owns the wire types, locators, limits,
and errors. It has zero imports. The standalone CLI consumes a generated copy. Build MCP and
OpenAPI schemas from the contract's JSON Schema objects. Error handlers supply a concrete
`next` call with transport-neutral arguments. Adapters render it for their own transport.

Retrieval core takes a viewer and arguments and returns contract types. Pure extractors and
scanners live here with the indexing, find, grep, and read services. Keep HTTP, MCP, React,
`Request`, and `Response` at the boundary. One `scheduleContentIndex(siteId, cause)` entry point
handles indexing after version commits, title, description, or tag changes, and data writes
or restores.

The metadata stores own SQL and the storage layer owns bytes. Ranking and snippets belong
to the core. Optional OCR, rendering, and embedding providers live under `providers/`,
behind interfaces, with a null provider when unconfigured. Core works without those providers.

Application handlers own authentication, gates, rate limiting, validation, and error mapping.
Transport adapters bind those handlers and present the answers. Keep ranking, snippet selection,
and extraction in the core so adapters return the same answer for the same viewer and question.

Treat locator paths as untrusted. Run user-supplied storage paths through `safeRelativePath`.


The content index follows the current version. It keeps the raw file SHA-256 and keys the
text cache by that digest, extractor, extractor version and per-text cap. This lets a
Markdown upload and an HTML upload with identical bytes retain their respective extraction
rules. Content-backed storage and streaming upload receipts already have file digests.
Edits and forks reuse digests from an indexed immutable base. For older files with no
digest, the indexer hashes in bounded reads and keeps only the prefix that extraction can
use. An artifact's file rows carry the open text length after applying its shared budget.
An artifact budget cut gets its own cache key and tokens for the retained prefix.

Only current file rows hold cache entries alive. A rollback reuses cached text when it is
still present, and rebuilds it after maintenance has pruned it. Cache writes deduplicate
across replicas. Concurrent misses on different replicas may both extract before either
insert commits.

Extraction (extract/) never runs code and needs no parser dependency. HTML gives its prose
first, then the contents of inline scripts as written, templates, noscripts and SVG
text/title/desc. Text-like files (.js, .mjs, .cjs, .json, .csv, .tsv, .xml, .svg, .yml,
.yaml) are taken as they are, and pdf/docx/pptx are read anywhere in a folder under the
document cap; *.min.js and *.map are skipped. Long base64 and data: runs are stored as
`[base64 N bytes]`; for tokens only, \uXXXX escapes and HTML entities are decoded and
words over 40 characters are dropped. Script/data rows and folder documents carry gate
"source", everything else gate "text", so the search setting
(RESLOPE_RETRIEVAL_SEARCH_SOURCE_FILES, default on) can be applied at query time without
re-indexing.
