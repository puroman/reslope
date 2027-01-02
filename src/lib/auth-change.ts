import { authChangeCookie } from "@reslope/contracts/session-change";
import { appBasePath } from "@/lib/app-path";

/** Readable by the page, unlike every other cookie. An empty value with no seconds removes it. */
export function authChangeMark(secure: boolean, value: string, seconds: number) {
  const { name, path } = authChangeCookie(secure, appBasePath());
  return `${name}=${value}; Path=${path}; Expires=${new Date(Date.now() + seconds * 1000).toUTCString()}; Max-Age=${seconds}${secure ? "; Secure" : ""}; SameSite=lax`;
}
