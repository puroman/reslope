import { expect, it } from "vitest";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { listedAddresses } from "./fixtures/api-contract";

/** Public operations of docs/API.md that the description still lacks. Entries only leave this list. */
const notYetDescribed = [
  "GET /api/v1/artifacts/<slug>/sharing",
  "PUT /api/v1/artifacts/<slug>/sharing",
  "GET /api/v1/artifacts/<slug>/shares",
  "POST /api/v1/artifacts/<slug>/shares",
  "PATCH /api/v1/artifacts/<slug>/shares/<shareId>",
  "DELETE /api/v1/artifacts/<slug>/shares/<shareId>",
  "GET /api/v1/artifacts/<slug>/comments/<threadId>",
  "GET /api/v1/artifacts/<slug>/comments/<threadId>/messages",
  "POST /api/v1/artifacts/<slug>/comments/<threadId>/messages",
  "GET /api/v1/artifacts/<slug>/comments/<threadId>/result",
  "PATCH /api/v1/artifacts/<slug>/comments/<threadId>/result",
  "GET /api/v1/artifacts/<slug>/comments/<threadId>/agent-context",
  "GET /api/v1/artifacts/<slug>/comments/agent-list",
];

/** Parameter names differ between the two documents, so only their places count. */
const address = (text: string) => text.replace(/<[^>]+>|\{[^}]+\}/g, "{}");

it("describes every public operation of docs/API.md, apart from a list that only shrinks", () => {
  const described = new Set(Object.entries(document.paths as Record<string, object>)
    .flatMap(([path, item]) => Object.keys(item).map(method => address(method.toUpperCase() + " " + path))));
  const missing = listedAddresses("Public addresses").filter(listed => !described.has(address(listed)));
  // A new gap, an entry that is now described and an entry that no longer exists all fail here.
  expect([...new Set(missing)].sort()).toEqual([...notYetDescribed].sort());
});
