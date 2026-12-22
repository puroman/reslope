import { expect, it } from "vitest";
import { buildHistoryPack, unpackHistoryFile } from "@/lib/history-pack";

it("stores related binary revisions and restores the exact selected revision", async () => {
  const base = Buffer.alloc(256_000);
  for (let i = 0; i < base.length; i++) base[i] = (i * 157) % 251;
  const changed = Buffer.from(base);
  changed[901] ^= 255;
  const { pack, ids } = await buildHistoryPack([base, changed]);
  expect(pack.length).toBeLessThan(base.length);
  expect(await unpackHistoryFile(pack, ids[1], changed.length)).toEqual(
    changed,
  );
  await expect(
    unpackHistoryFile(pack, ids[1], changed.length - 1),
  ).rejects.toThrow();
});
