# One handler for HTTP and MCP

`apps/api/src/http` binds routes to handlers here. MCP imports `src/lib/mcp/api.ts`,
which re-exports `api-dispatch.ts`. The dispatcher passes allowed headers and
the abort signal to a local `Request` and calls the handler directly.

Keep authentication, origin and rate checks, input validation and the response
contract here. Use `src/lib/api-http/index.ts` for parsing and error responses.
Delegate site, upload, discussion and sharing decisions to their services.

- Send writes through `publication-service.ts` for authorization. Only an
  applied version commit triggers a version event. Only tests may publish
  without a request or override pointers via `test/publication-fixtures.ts`.
- Keep queries in `db-<area>.ts` and row conversions, IDs and types in
  `metadata-model.ts`. `npm run check:architecture` prevents `db.ts` from
  importing or re-exporting areas and other production modules from opening drivers.

`test/application-boundaries.test.ts` checks that libraries stay independent of
the HTTP and web apps and the connection stays independent of publication.
Check behavior with HTTP/MCP parity, route, publication and PostgreSQL tests.
