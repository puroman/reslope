import { API_VERSION, API_VERSION_HEADER } from "@reslope/contracts/api-paths";

/** Answers as the API listener does, for a CLI client whose calls go straight to the handlers. */
export function currentServer(answer: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await answer(input, init);
    const headers = new Headers(response.headers);
    headers.set(API_VERSION_HEADER, API_VERSION);
    return new Response(response.body, { status: response.status, headers });
  };
}
