import { routes as real } from "../../apps/api/src/http/listener";
import { asPage } from "./csrf";

/** The product's own API, asked as the app's pages and released clients ask it: a write signed with a cookie carries its token. */
export function routes(...args: Parameters<typeof real>) {
  const app = real(...args), send = asPage(async request => app.fetch(request), args[0]);
  return Object.assign(Object.create(app) as typeof app, {
    fetch: send as typeof app.fetch,
    request: ((input: Request | string, init?: RequestInit) =>
      send(new Request(input instanceof Request ? input : new URL(String(input), "http://localhost"), init))) as typeof app.request,
  });
}
