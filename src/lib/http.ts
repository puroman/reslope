import { browserCookies } from "./sign-in/cookies";
import { cookie, forwardedProto } from "./requests/address";
export { forwardedProto, type HeaderBag } from "./requests/address";

export const readCookie = (request: Request, name: string) => cookie(request.headers.get("cookie"), name);
export const isSecureRequest = ({ url, headers }: Request) =>
  new URL(url).protocol === "https:" || forwardedProto(headers) === "https";

export function requestCookies(request: Request) {
  const raw = request.headers.get("cookie");
  return browserCookies(isSecureRequest(request), raw, key => cookie(raw, key));
}
