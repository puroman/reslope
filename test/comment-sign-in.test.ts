// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import CommentSignIn from "@reslope/ui/comments/comment-sign-in";

afterEach(() => {
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("signing in from a draft returns to the same comment thread in a new tab", () => {
  history.replaceState(null, "", "/v/example?comments=all#t1");
  // A framed reader must not return to the page around it.
  const outer = { location: new URL("/", location.href) };
  vi.stubGlobal("window", { location: window.location, parent: outer, top: outer });
  const onRefresh = vi.fn();
  const prompt = document.createElement("template");
  prompt.innerHTML = renderToStaticMarkup(createElement(CommentSignIn, { onRefresh, draft: true }));

  const link = prompt.content.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("/api/auth/login?return_to=%2Fv%2Fexample%3Fcomments%3Dall%23t1");
  expect(link).toMatchObject({ target: "_blank", rel: "noreferrer" });
  expect(prompt.content.querySelector("button")).toMatchObject({ type: "button", textContent: "Refresh access" });
  expect(prompt.content.textContent).toContain("Your draft stays here.");
  expect(renderToStaticMarkup(createElement(CommentSignIn, { onRefresh }))).not.toContain("draft");
  expect(onRefresh).not.toHaveBeenCalled();
});

it("refreshing access leaves the draft unsent and waits for the pending check", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const form = document.createElement("form");
  const submit = vi.fn((event: Event) => event.preventDefault());
  form.addEventListener("submit", submit);
  document.body.append(form);
  const root = createRoot(form);
  const onRefresh = vi.fn();
  const show = (busy: boolean) => act(() => root.render(createElement(CommentSignIn, { onRefresh, busy })));
  try {
    await show(false);
    const button = form.querySelector("button")!;
    expect(onRefresh).not.toHaveBeenCalled();
    button.click();
    expect(onRefresh).toHaveBeenCalledOnce();
    await show(true);
    expect(button.disabled).toBe(true);
    button.click();
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    form.remove();
  }
});
