import { secondsToWait } from "@reslope/connections/wait";
import { net, session } from "electron";
import type { Answer } from "./servers/check";

/** Asks an address that is not trusted yet: no cookies, no redirects, and a limit on time and size. */
export function read(address: string, { time = 10_000, size = 64 * 1024 } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = net.request({ url: address, session: session.fromPartition("check"), credentials: "omit", redirect: "manual", cache: "no-store" });
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      settle();
      request.abort();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("No answer in time"))), time);
    request.setHeader("accept", "application/json");
    request.on("error", error => finish(() => reject(error)));
    request.on("redirect", status => finish(() => resolve({ status, body: "" })));
    request.on("response", response => {
      const chunks: Buffer[] = [];
      let length = 0;
      const answer = (body: string) => finish(() => resolve({ status: response.statusCode, body, retryAfter: secondsToWait({ headers: { get: name => String(response.headers[name] ?? "") } }) }));
      response.on("data", chunk => {
        length += chunk.length;
        if (length > size) answer("");
        else chunks.push(chunk);
      });
      response.on("end", () => answer(Buffer.concat(chunks).toString("utf8")));
      response.on("error", (error: Error) => finish(() => reject(error)));
    });
    request.end();
  });
}
