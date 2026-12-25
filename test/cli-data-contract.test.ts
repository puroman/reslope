import * as limits from "@reslope/contracts/artifact-data";
import { dataBatchWrites } from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { z } from "zod";
import * as copied from "../cli/src/data-contract";
import { DocumentEngine } from "@/lib/data/engine";

it("the command line checks a batch as the server does", () => {
  expect(z.toJSONSchema(copied.dataBatchWrites)).toEqual(z.toJSONSchema(dataBatchWrites));
  for (const name of ["DATA_BATCH_MAX_WRITES", "DATA_BATCH_MAX_BYTES", "MAX_DOCUMENT_BYTES"] as const) expect(copied[name], name).toBe(limits[name]);
  expect(readFileSync("cli/src/client.ts", "utf8")).toContain(`"${dataRuntimeProtocol.dbDisabledHeader}"`);
});

it("the command line offers the times of a reservation that the server keeps", () => {
  const engine = new DocumentEngine(":memory:"), { min, max } = copied.RESERVATION;
  try {
    const reserve = (updatedBy: string, ttlMs: number) => engine.applyPreparedAcquire({ action: "acquire", key: { path: "docs/one", segments: ["docs", "one"], collection: "docs", id: "one" }, ttlMs }, { updatedBy });
    const now = Date.now();
    const at = (ms: number) => { const real = Date.now; Date.now = () => now + ms; return () => { Date.now = real; }; };
    for (const [ttl, asked] of [[min, 1], [max, max * 10]] as const) {
      let back = at(0);
      try { expect(reserve("ann", asked)).not.toBeNull(); } finally { back(); }
      back = at(ttl - 1);
      try { expect(reserve("ben", min)).toBeNull(); } finally { back(); }
      back = at(ttl);
      try { expect(reserve("ann", min)).not.toBeNull(); } finally { back(); }
    }
  } finally { engine.close(); }
});
