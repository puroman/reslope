import { commentTextParts, safeCommentLink } from "@reslope/ui/comments/core/format";

/** What becomes of an address in a comment: where it leads, or nothing. The web's own test, `test/comment-format.test.ts`, uses this list
    too, so a change here changes that test. The state `comment-links` tries it on the engine of a phone, whose `URL` and patterns are others. */
export const addresses: [address: string, leadsTo: string | null][] = [
  ["https://example.com", "https://example.com/"],
  ["http://example.com:8080/a?b=c#d", "http://example.com:8080/a?b=c#d"],
  ["HTTPS://EXAMPLE.COM/A", "https://example.com/A"],
  // The browser takes this one for a slash, so what follows is no host.
  ["https://bank.example\\@evil.example", "https://bank.example/@evil.example"],
  ["https://bank.example/@evil.example", "https://bank.example/@evil.example"],
  ["https://bank.example@evil.example", null],
  ["https://bank.example:443@evil.example/a", null],
  ["https://:secret@evil.example", null],
  ["https://user:pass@example.com", null],
  ["https://bank.example%40evil.example", null],
  ["javascript:alert(1)", null],
  ["JavaScript:alert(1)", null],
  ["data:text/html,x", null],
  ["intent://example.com#Intent;end", null],
  ["tel:112", null],
  ["//example.com", null],
  ["https://", null],
  ["https://example.com\n", null],
  ["java\tscript:alert(1)", null],
  ["https://exa\u0000mple.com", null],
  ["https://example.com/\u0085", null],
  ["https://exa mple.com", null],
];

type Part = string | { code: string } | { link: string; to: string };
/** What becomes of a text. */
export const texts: [body: string, parts: Part[]][] = [
  ["Before\n`hello()` [guide](https://example.com) after", ["Before\n", { code: "hello()" }, " ", { link: "guide", to: "https://example.com/" }, " after"]],
  ["`https://example.com` **no** `open", [{ code: "https://example.com" }, " **no** `open"]],
  ["<img src=x onerror=alert(1)> [click](javascript:alert)", ["<img src=x onerror=alert(1)> [click](javascript:alert)"]],
  ["[bank](https://bank.example@evil.example) https://bank.example@evil.example", ["[bank](https://bank.example@evil.example) https://bank.example@evil.example"]],
  // Never a part of a username as a link to a different host.
  ["https://user)name@docs.example/a", ["https://user)name@docs.example/a"]],
  ["https://docs.example/Project_(Plan_(2026))/notes", [{ link: "https://docs.example/Project_(Plan_(2026))/notes", to: "https://docs.example/Project_(Plan_(2026))/notes" }]],
  ["See https://example.com/a。 Then", ["See ", { link: "https://example.com/a", to: "https://example.com/a" }, "。 Then"]],
  ["(at https://example.com/a), \"https://example.com/b\".", ["(at ", { link: "https://example.com/a", to: "https://example.com/a" }, "), \"", { link: "https://example.com/b", to: "https://example.com/b" }, "\"."]],
  ["https://example.com/Slope_(ski)", [{ link: "https://example.com/Slope_(ski)", to: "https://example.com/Slope_(ski)" }]],
  ["[slope](https://example.com/Slope_(ski))!", [{ link: "slope", to: "https://example.com/Slope_(ski)" }, "!"]],
];

const partsOf = (body: string) => commentTextParts(body).map((part): Part => part.kind === "link" ? { link: part.text, to: part.href } : part.kind === "code" ? { code: part.text } : part.text);

/** The cases that come out otherwise on this engine, each in one line. A phone's own `URL` has to be put right then, not the shared rules. */
export function wrongLinks() {
  const wrong: string[] = [];
  const check = (what: string, run: () => unknown, wanted: unknown) => {
    let got;
    try { got = JSON.stringify(run()); } catch (error) { got = String(error); }
    if (got !== JSON.stringify(wanted)) wrong.push(`${JSON.stringify(what)}: ${got}`);
  };
  for (const [address, leadsTo] of addresses) check(address, () => safeCommentLink(address), leadsTo);
  for (const [body, parts] of texts) {
    check(body, () => partsOf(body), parts);
    check(body, () => commentTextParts(body).every(({ text, start }) => body.slice(start, start + text.length) === text), true);
  }
  return wrong;
}
