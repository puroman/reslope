import type { MountedPath } from "@reslope/contracts/mount-path";
import { pageFetch } from "./page-account";

type RequestOptions = { method?: string; body?: unknown; signal?: AbortSignal };

export function createJsonRequest(path: MountedPath) {
  return async function request<T>(route: string, options: RequestOptions = {}): Promise<T> {
    const response = await pageFetch(path(route), {
      method: options.method ?? "GET",
      credentials: "same-origin",
      signal: options.signal,
      headers: options.body === undefined ? undefined : { "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const data = await response.text().then(text => text ? JSON.parse(text) : {}).catch(cause => {
      // An answer that broke off must not pass as an empty one.
      if (response.ok) throw cause;
      return {};
    });
    if (!response.ok) throw Object.assign(new Error(data?.error || String(response.status)), { status: response.status });
    return data as T;
  };
}
