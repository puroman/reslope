import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { avatarInitial, avatarSource } from "@reslope/ui/user-avatar";

it("uses the first letter of the name, or ? when there is none", () => {
  expect(avatarInitial("  ada")).toBe("A");
  expect(avatarInitial("陈小明")).toBe("陈");
  expect(avatarInitial("")).toBe("?");
  expect(avatarInitial(null)).toBe("?");
});

it("only renders http(s) picture URLs", () => {
  expect(avatarSource("https://lh3.googleusercontent.com/a/x")).toBe("https://lh3.googleusercontent.com/a/x");
  expect(avatarSource("javascript:alert(1)")).toBeNull();
  expect(avatarSource("data:image/png;base64,AAAA")).toBeNull();
  expect(avatarSource(null)).toBeNull();
  expect(avatarSource("")).toBeNull();
});

it("hides the referrer, lazy-loads and falls back to the initial on error", () => {
  const source = readFileSync("packages/ui/user-avatar.tsx", "utf8");
  expect(source).toContain('referrerPolicy="no-referrer"');
  expect(source).toContain('alt=""');
  expect(source).toContain('loading="lazy"');
  expect(source).toContain("onError");
});

it("shows the picture in the header account button and the participant stack", () => {
  for (const file of ["packages/ui/account-button.tsx", "packages/ui/design/avatar.tsx"]) {
    expect(readFileSync(file, "utf8")).toContain("<UserAvatar");
  }
});
