import { browserRandomId } from "@reslope/ui/browser-random-id";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); });

it("returns the browser's identifier verbatim", () => {
  const randomUUID = vi.fn().mockReturnValue("native-id");
  vi.stubGlobal("crypto", { randomUUID });
  expect(browserRandomId()).toBe("native-id");
  expect(randomUUID).toHaveBeenCalledOnce();
});

it.each([
  { bytes: Array(16).fill(255), id: "ffffffff-ffff-4fff-bfff-ffffffffffff" },
  { bytes: Array.from({ length: 16 }, (_, index) => index), id: "00010203-0405-4607-8809-0a0b0c0d0e0f" },
])("formats one random block as $id when randomUUID is absent", ({ bytes, id }) => {
  const getRandomValues = vi.fn((block: Uint8Array) => {
    expect(block).toBeInstanceOf(Uint8Array);
    expect(block).toHaveLength(16);
    block.set(bytes);
    return block;
  });
  vi.stubGlobal("crypto", { getRandomValues });
  expect(browserRandomId()).toBe(id);
  expect(getRandomValues).toHaveBeenCalledOnce();
});
