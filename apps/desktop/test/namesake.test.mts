import assert from "node:assert/strict";
import { it } from "node:test";
import { differsAtEnd } from "../src/app/namesake.ts";

it("keeps the end of an address only when that is what tells it from the others", () => {
  for (const [address, others, end] of [
    ["127.0.0.1:44125", ["127.0.0.1:44305"], true],
    ["example.test/reslope", ["example.test/studio"], true],
    ["paris.reslope.example.test", ["berlin.reslope.example.test"], false],
    ["example.test", ["example.test/studio"], true],
    ["example.test/studio", ["example.test"], true],
    ["paris.example.test", ["berlin.example.test", "rome.example.test"], false],
  ] as const) assert.equal(differsAtEnd(address, [...others]), end, address);
});
