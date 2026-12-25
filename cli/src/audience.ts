/** The words for who can open something, for `access`, `publish` and `folders share`, with the server's own (packages/contracts/src/sharing-policy.ts). */
import type { AccessLevel } from "./client.js";
import { t } from "./i18n.js";

const words = {
  private: { server: "private", label: "private", means: "only you, and people whom you gave access" },
  team: { server: "tenant", label: "members of the workspace", means: "members of the workspace of each artifact, except guests" },
  login: { server: "login", label: "signed-in people", means: "every signed-in person on this server, except guests" },
  unlisted: { server: "anyone", label: "anyone with the link", means: "anyone who has the link, without signing in" },
  public: { server: "public", label: "public", means: "everybody, and it is listed in Discover" },
};
export type Audience = keyof typeof words;
export const audiences = Object.keys(words) as Audience[];
/** `access` has no word for signed-in people yet: the server does not take one there. */
export const accessLevels: AccessLevel[] = audiences.filter(word => word !== "login");
export const serverWord = (word: Audience) => words[word].server;
/** Of the server's words only `passcode` has none here: it belongs to a single artifact. */
export const ourWord = (server: string) => audiences.find(word => words[word].server === server) ?? server;
export const audienceText = (server: string) => t(words[ourWord(server) as Audience]?.label ?? (server === "passcode" ? "people with the passcode" : server));
export const audienceHelp = (other: { [word in Audience]?: string } = {}) => audiences.map(word => `  ${word.padEnd(9)} ${t(other[word] ?? words[word].means)}`).join("\n");

const order = audiences.map(serverWord);
/** Whether somebody may open it afterwards who may not now. When in doubt, yes. */
export function opensFurther(before: string, after: string) {
  if (before === after || after === "private") return false;
  if (!order.includes(before) || !order.includes(after)) return !["anyone", "public"].includes(before);
  return order.indexOf(after) > order.indexOf(before);
}
