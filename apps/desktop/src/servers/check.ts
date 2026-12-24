import { createConnections, memoryStores } from "@reslope/connections";

/** Why an address cannot be added. Each one has its own message in the app. */
export type Problem = "invalid" | "insecure" | "unreachable" | "moved" | "other" | "old" | "new";

export interface Found { baseUrl: string; allowInsecureHttp: boolean; name: string }
export type Checked = { found: Found } | { problem: Problem; address: string };

/** What a server said. The caller reads it, follows no redirect and limits the time and the size. */
export interface Answer { status: number; body: string }
export type Read = (address: string) => Promise<Answer>;

const local = /^(localhost|127(\.\d+){3}|\[::1\])(:\d+)?(\/|$)/i;

/** The address as people see it. An address without encryption keeps its "http://", as a reminder. */
export function shortAddress({ baseUrl, allowInsecureHttp }: Pick<Found, "baseUrl" | "allowInsecureHttp">) {
  return allowInsecureHttp ? baseUrl : baseUrl.replace(/^https?:\/\//, "");
}

/** Takes what people type or paste. The connection list decides whether the address is valid and whether it is encrypted. */
async function readAddress(text: string) {
  const typed = text.trim();
  const address = /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : (local.test(typed) ? "http://" : "https://") + typed;
  try {
    return await createConnections(memoryStores()).add({ baseUrl: address.replace(/[?#].*$/, ""), allowInsecureHttp: true });
  } catch { return null; }
}

/** A server chooses its own name, so it must not hide or reorder the text around it, or look empty. */
function cleanName(value: string) {
  // U+2800 is an empty Braille cell. Fillers such as U+3164 are among the characters that fonts leave out.
  if (!/[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(value)) return "";
  return [...value.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim()].slice(0, 60).join("");
}

export async function checkServer(text: string, allowInsecureHttp: boolean, read: Read): Promise<Checked> {
  const server = await readAddress(text);
  if (!server) return { problem: "invalid", address: text.trim() };
  const address = shortAddress(server);
  const fail = (problem: Problem) => ({ problem, address });
  if (server.allowInsecureHttp && !allowInsecureHttp) return fail("insecure");

  let answer: Answer;
  try { answer = await read(server.baseUrl + "/api/v1/instance"); } catch { return fail("unreachable"); }
  if (answer.status >= 300 && answer.status < 400) return fail("moved");
  if (answer.status >= 500) return fail("unreachable");
  let instance;
  try { instance = JSON.parse(answer.body); } catch { return fail("other"); }
  if (answer.status !== 200 || typeof instance?.displayName !== "string" || typeof instance.signInEnabled !== "boolean") return fail("other");
  // Servers list the versions of their API since 0.3.0. They do not say which release they run.
  if (!Array.isArray(instance.apiVersions)) return fail("old");
  if (!instance.apiVersions.includes("1")) return fail("new");
  return { found: { baseUrl: server.baseUrl, allowInsecureHttp: server.allowInsecureHttp, name: cleanName(instance.displayName) || address } };
}
