import { server } from "./server";

/** Why an address cannot be added. Each app has its own message for each one. */
export type Problem = "invalid" | "insecure" | "unreachable" | "moved" | "other" | "old" | "new";

export interface Address { baseUrl: string; allowInsecureHttp: boolean }
export interface Found extends Address { name: string }
export type Checked = { found: Found } | { problem: Problem; address: string; /** Of an `old` server, if it says one. */ release?: string };

/** What a server said. The caller reads it, follows no redirect and limits the time and the size. */
export interface Answer { status: number; body: string }
export type Read = (address: string) => Promise<Answer>;

/** The address as people see it. An address without encryption keeps its "http://", as a reminder. */
export function shortAddress({ baseUrl, allowInsecureHttp }: Address) {
  return allowInsecureHttp ? baseUrl : baseUrl.replace(/^https?:\/\//, "");
}

/** A word before a colon is a scheme, unless a port follows: `ftp:/team` has one and `team:8080` has none. */
const scheme = /^[a-z][a-z\d+.-]*:(?!\d+(?:[/?#]|$))/i;
/** `https//team` and `ht!tp://team` have a scheme that is written badly. It must not become the name of a server. */
const badScheme = /^[^./]+\/\//;

/** Takes what people type or paste. Pass `allowInsecureHttp` only if the person agreed to an address without encryption. */
export function readAddress(text: string, allowInsecureHttp: boolean): Address | { problem: "invalid" | "insecure"; address: string } {
  const typed = text.trim().split(/[?#]/, 1)[0];
  let read: Address;
  try {
    const bare = !scheme.test(typed);
    if (bare && badScheme.test(typed)) throw new Error("Invalid server URL");
    read = server(bare ? "http://" + typed : typed, true);
    // A name such as r7k2.localhost has no certificate, but it needs the yes: some systems ask the network where it is.
    if (bare && read.allowInsecureHttp && !new URL(read.baseUrl).hostname.endsWith(".localhost")) read = server("https://" + typed);
  } catch { return { problem: "invalid", address: text.trim() }; }
  if (read.allowInsecureHttp && !allowInsecureHttp) return { problem: "insecure", address: shortAddress(read) };
  return { baseUrl: read.baseUrl, allowInsecureHttp: read.allowInsecureHttp };
}

/** A server chooses its own name, so it must not hide or reorder the text around it, or look empty. */
function cleanName(value: string) {
  // U+2800 is an empty Braille cell. Fillers such as U+3164 are among the characters that fonts leave out.
  if (!/[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(value)) return "";
  return [...value.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim()].slice(0, 60).join("");
}

/** `requires` names the features the app cannot work without, as docs/API.md lists them. A server that lacks one is `old`. */
export async function checkServer(text: string, allowInsecureHttp: boolean, read: Read, requires: readonly string[] = []): Promise<Checked> {
  const server = readAddress(text, allowInsecureHttp);
  if ("problem" in server) return server;
  const address = shortAddress(server);
  const fail = (problem: Problem) => ({ problem, address });

  let answer: Answer;
  try { answer = await read(server.baseUrl + "/api/v1/instance"); } catch { return fail("unreachable"); }
  if (answer.status >= 300 && answer.status < 400) return fail("moved");
  if (answer.status >= 500) return fail("unreachable");
  let instance;
  try { instance = JSON.parse(answer.body); } catch { return fail("other"); }
  if (answer.status !== 200 || typeof instance?.displayName !== "string" || typeof instance.signInEnabled !== "boolean") return fail("other");
  // Servers list the versions of their API since 0.3.0. Those up to 0.3.2 do not say which release they run.
  const { apiVersions, features, release } = instance, listed = Array.isArray(apiVersions);
  if (listed && !apiVersions.includes("1")) return fail("new");
  if (!listed || !requires.every(name => Array.isArray(features) && features.includes(name))) {
    return { ...fail("old"), ...(typeof release === "string" && /^\d{1,5}(?:\.\d{1,5}){2}$/.test(release) && { release }) };
  }
  return { found: { ...server, name: cleanName(instance.displayName) || address } };
}
