import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uploadImage } from "@reslope/ui/comments/upload-image";

const image = { id: "cat_one", name: "figure.png", mimeType: "image/png", byteSize: 8, width: 2, height: 1 };
class FakeRequest {
  static last: FakeRequest;
  upload = {} as { onprogress(event: object): void };
  onload = () => {}; onerror = () => {}; ontimeout = () => {}; onabort = () => {};
  status = 201; responseText = JSON.stringify(image); timeout = 0;
  open = vi.fn(); send = vi.fn(); setRequestHeader = vi.fn(); getResponseHeader = vi.fn(() => "true");
  abort = vi.fn(() => this.onabort());
  constructor() { FakeRequest.last = this; }
}
beforeEach(() => { vi.stubGlobal("XMLHttpRequest", FakeRequest); });
afterEach(() => { vi.unstubAllGlobals(); });

it("reports how much was sent, then the image that the server kept", async () => {
  const progress = vi.fn(), form = new FormData();
  const { done } = uploadImage("/images", form, "share", progress);
  const request = FakeRequest.last;
  expect(request.open).toHaveBeenCalledWith("POST", "/images");
  expect(request.setRequestHeader).toHaveBeenCalledWith("x-artifact-share", "share");
  expect(request.send).toHaveBeenCalledWith(form);
  request.upload.onprogress({ lengthComputable: true, loaded: 5, total: 10 });
  request.upload.onprogress({ lengthComputable: false, loaded: 7, total: 0 });
  request.upload.onprogress({ lengthComputable: true, loaded: 10, total: 10 });
  expect(progress.mock.calls).toEqual([[50], [100]]);
  request.onload();
  expect(await done).toEqual({ image, resized: true });
});

it("rejects a refusal with its code, a broken answer, a lost connection and a cancelled upload", async () => {
  const start = () => uploadImage("/images", new FormData(), undefined, () => {});
  const refused = start();
  Object.assign(FakeRequest.last, { status: 413, responseText: '{"code":"image_too_large"}' }).onload();
  await expect(refused.done).rejects.toMatchObject({ code: "image_too_large" });
  for (const responseText of ["<html>", "null", '{"id":"cat_one"}']) {
    const broken = start();
    Object.assign(FakeRequest.last, { responseText }).onload();
    await expect(broken.done).rejects.toThrow("Image upload failed");
  }
  const lost = start();
  FakeRequest.last.onerror();
  await expect(lost.done).rejects.toThrow("Image upload failed");
  const cancelled = start();
  cancelled.cancel();
  await expect(cancelled.done).rejects.toThrow("Image upload failed");
});
