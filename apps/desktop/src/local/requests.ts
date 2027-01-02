import { createRequests, RequestError } from "@reslope/connections/requests";

interface Start {
  address: string;
  /** The account of the library's person. */
  owner: string;
  /** Whether the server of this start still has the address. If not, another program can have it. */
  serves(): boolean;
}

/** What the app itself asks the library on this computer, with the rules of the shared requests. `send` keeps the cookies of the library alone. */
export function createLibraryRequests(send: (url: string, init: RequestInit) => Promise<Response>) {
  let now: Pick<Start, "address" | "serves"> & { fetch: typeof fetch } | undefined;

  /** Each start has its own requests, so that nothing of an earlier one is used again. */
  function opened({ address, owner, serves }: Start) {
    let token: Promise<string> | undefined;
    /** The session lasts as long as the start, and its token with it. Only an answer is kept. */
    const signed = async (url: string, init: RequestInit) => {
      if (!/^(?:POST|PUT|PATCH|DELETE)$/i.test(init.method ?? "GET")) return send(url, init);
      token ??= send(address + "/api/v1/auth/csrf", { credentials: "include", redirect: "error" })
        .then(async answer => JSON.parse(await answer.text()).token ?? Promise.reject(new Error("The library has no session")));
      token.catch(() => { token = undefined; });
      const given = await token.catch(() => "");
      init.signal?.throwIfAborted();
      return send(url, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), "Reslope-CSRF": given } });
    };
    const requests = createRequests({
      connections: { get: async () => ({ baseUrl: address, account: { subject: owner } }) },
      network: { send: (_, url, init) => serves() ? signed(url, init) : Promise.reject(new Error("The library does not run")) },
      signIn: {
        /** Only a start opens a session, because the proof works once. This says whether it is still there. */
        async openSession(_, ask) {
          try {
            const answer = await ask(address + "/api/v1/auth/me", { credentials: "include", redirect: "error", signal: AbortSignal.timeout(10_000) });
            if (answer.status !== 200) return { ok: false, reason: "offline", status: answer.status };
            const { user } = JSON.parse(await answer.text());
            return user ? { ok: true, value: { accountId: user.id } } : { ok: false, reason: "signed-out" };
          } catch { return { ok: false, reason: "offline" }; }
        },
        // Nobody signs out of the library. Its session ends with it.
        signOut: async () => ({ ok: false, reason: "signed-out" }),
      },
    });
    now = { address, serves, fetch: requests.fetchFor(owner) };
  }

  return {
    opened,
    /**
     * A `fetch` for the library, with the contract of `fetchFor` in `@reslope/connections/requests`, but for a path. It asks at the address of the last start.
     * If the library does not run, it throws a `RequestError` with "offline". If its session has ended, with "signed-out": the person has to start the library again.
     */
    async fetch(path: string, init?: RequestInit): Promise<Response> {
      // SECURITY: "//other", "/\other" and a full address name another server.
      if (!path.startsWith("/api/v1/")) throw new TypeError("Pass a path that begins with /api/v1/");
      if (!now?.serves()) throw new RequestError({ ok: false, reason: "offline" });
      return now.fetch(now.address + path, init);
    },
  };
}
