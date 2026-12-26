import { MAX_DOCUMENT_BYTES } from "@reslope/contracts/artifact-data";
import { dataPageWriteHeader, dataPageWriteRequest, dataReadRequest, dataRuntimeRequest } from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";
import type { PreviewAddress } from "@reslope/contracts/browser";
import { commentComposerTargetSchema, type CommentComposerTarget } from "@reslope/contracts/discussions/contracts";
import { canonicalPreviewPath } from "@reslope/contracts/discussions/preview-path";
import { RequestError } from "@reslope/connections/requests";
import { z } from "zod";
import { readBytes, type Send } from "./answer";
import page from "./artifact-page";
import { isPreview, web } from "./web-address";

const { maxSubscriptions, dbDisabledHeader } = dataRuntimeProtocol;
/** A document of the largest size, with its path and what goes around it. */
const longestMessage = MAX_DOCUMENT_BYTES + 8 * 1024;
const largestAnswer = 8 * 1024 * 1024;
/** As many as the page's host has at a time, its stream of events and its look at how fresh the data is. */
const most = 2 * maxSubscriptions + 2;
/** What the first sign of the artifact may take, in milliseconds. */
const slow = 20_000;

const paths = { discover: "/data", read: "/data/read", write: "/data/write", freshness: "/data/freshness", runtime: "/data/runtime", events: "/events" };
/** All that the page's host reads. */
const answerHeaders = [dataPageWriteHeader, dbDisabledHeader, "retry-after"];
const runtimeActions = ["permissions", "roles", "metadata", "me", "can", "profiles", "search", "connector_status", "connector_run"];

const common = { nonce: z.string(), id: z.number() };
/** Everything that the page can say. A message with anything more in it is refused as a whole. */
const message = z.discriminatedUnion("op", [
  z.strictObject({ ...common, op: z.enum(["discover", "freshness", "events"]) }),
  z.strictObject({ ...common, op: z.literal("read"), body: dataReadRequest.refine(({ action, as_level }) => action !== "profiles" && !as_level) }),
  z.strictObject({ ...common, op: z.literal("write"), body: dataPageWriteRequest, binding: z.string().regex(/^[a-f\d]{64}$/), key: z.string().regex(/^[a-f\d]{32}$/) }),
  z.strictObject({ ...common, op: z.literal("runtime"), body: dataRuntimeRequest.refine(({ action }) => runtimeActions.includes(action)) }),
  z.strictObject({ ...common, op: z.literal("shown") }),
  z.strictObject({ ...common, op: z.literal("empty"), left: z.boolean() }),
  z.strictObject({ ...common, op: z.literal("stop"), call: z.number() }),
  z.strictObject({ ...common, op: z.literal("link"), address: z.string().max(2048) }),
  z.strictObject({ ...common, op: z.literal("compose"), file: z.string().max(1024), target: commentComposerTargetSchema.optional() }),
]);
type Call = Exclude<z.infer<typeof message>, { op: "shown" | "empty" | "stop" | "link" | "compose" }>;

/** What the page says, before it adds the one-time value and the number. */
export type FromPage = { op: string; [argument: string]: unknown };
/** What the app says. An answer without a status means that there was none. */
export type ToPage =
  | { start: { nonce: string; address: string; binding: string } }
  | { renew: string }
  | { id: number; status?: number; headers?: Record<string, string>; body?: string; events?: true }
  | { id: number; event: string }
  | { id: number; end: true };

/** The app's own page around an artifact of this server. Load it with the server's origin as its address. */
export const pageAround = (baseUrl: string) =>
  // A policy ends a part at these characters, and a server may have them in its path.
  page.replace("PREVIEWS", () => `${baseUrl}/api/preview/`.replace(/[^\w:/.~%-]/g, each => `%${each.charCodeAt(0).toString(16).padStart(2, "0")}`));

interface Opening {
  baseUrl: string;
  slug: string;
  address: Pick<PreviewAddress, "url" | "versionId" | "binding">;
  /** A new random value for every load of the page. */
  nonce: string;
  /** The `fetchFor` of the account that opened the artifact. */
  send: Send;
  /** Runs a script in the page around the artifact, never in the artifact itself. */
  run: (script: string) => void;
  /** The page names an address. Whether a person has just tapped is for the caller to know, as for every link of an artifact. */
  onLink: (address: string) => void;
  /** The page asks for a new comment about a place in one of the artifact's files, or about all of that file. Whether a person has just tapped
      is for the caller to know. Says whether the comments opened, which is all that the page hears. */
  onCompose: (file: string, target?: CommentComposerTarget) => boolean;
  onShow: () => void;
  /** Nothing of the artifact came: ask for its address again, and show what the server says to that. */
  onLate: () => void;
  /** Later the frame has loaded something that is no page of the artifact. `left`: the page's policy refused what was to load, so there is an
      error now, or on an iPhone still the artifact. Otherwise it can be a plain file, or an answer that the system tells of. */
  onEmpty: (left: boolean) => void;
}

/**
 * Answers the app's own page around an artifact. The artifact's code can make that page say anything, so nothing it says is
 * trusted: server, account, artifact and version are fixed here for as long as the page is open. The page names one of a few
 * operations, and the request is built anew from checked arguments.
 */
export function openBridge({ baseUrl, slug, address, nonce, send, run, onLink, onCompose, onShow, onLate, onEmpty }: Opening) {
  const running = new Map<number, AbortController>();
  let last = 0, closed = false, known = false, late: ReturnType<typeof setTimeout> | undefined;

  /** Whether the artifact came is said once. */
  function came(tell: () => void) {
    if (known) return;
    known = true;
    clearTimeout(late);
    tell();
  }

  const tell = (said: ToPage) => run(`artifactPage(${JSON.stringify(said)});void 0`);

  async function answer(call: Call) {
    const { id, op } = call, stop = new AbortController();
    // The page or the end of it may have stopped this meanwhile.
    const reply = (said: Omit<Extract<ToPage, { status?: number }>, "id"> | { event: string } | { end: true }) => { if (running.get(id) === stop) tell({ id, ...said }); };
    running.set(id, stop);
    try {
      const response = await send(`${baseUrl}/api/v1/artifacts/${encodeURIComponent(slug)}${paths[op]}?version_id=${encodeURIComponent(address.versionId)}`, {
        signal: stop.signal,
        method: "body" in call ? "POST" : "GET",
        headers: {
          accept: op === "events" ? "text/event-stream" : "application/json",
          ..."body" in call && { "content-type": "application/json" },
          ...call.op === "write" && { [dataPageWriteHeader]: call.binding, "idempotency-key": call.key },
        },
        ..."body" in call && { body: JSON.stringify(call.body) },
      });
      const { status } = response, headers = Object.fromEntries(answerHeaders.flatMap(name => { const value = response.headers.get(name); return value === null ? [] : [[name, value]]; }));
      if (op === "events") {
        const events = status === 200 && response.headers.get("content-type")?.startsWith("text/event-stream");
        reply({ status, headers, ...events && { events } });
        if (events) await eachEvent(response, event => reply({ event }));
        reply({ end: true });
        return;
      }
      const body = await readBytes(response, largestAnswer);
      reply(body ? { status, headers, body: new TextDecoder().decode(body) } : {});
    } catch (error) {
      const failure = error instanceof RequestError ? error.failure : undefined;
      // These two are answers of the server, which the app's requests report as failures without what it said.
      reply(failure?.reason === "busy" ? { status: 429, headers: { "retry-after": `${failure.retryAfter}` }, body: '{"code":"rate_limited"}' } : failure?.reason === "signed-out" ? { status: 401 } : {});
    } finally {
      if (running.get(id) === stop) running.delete(id);
      // Ends what is still coming in.
      stop.abort();
    }
  }

  return {
    /** Once the page is there. A bridge is for one opening, so only the first time counts. */
    start() {
      if (closed || late) return;
      tell({ start: { nonce, address: address.url, binding: address.binding } });
      late = setTimeout(() => came(onLate), slow);
    },

    /** A message of the page, as text. */
    hear(text: string) {
      if (closed || text.length > longestMessage) return;
      let said;
      try { said = JSON.parse(text); } catch { return; }
      // Each number counts once, so nothing can be said again.
      if (said?.nonce !== nonce || !Number.isSafeInteger(said.id) || said.id <= last) return;
      const id: number = last = said.id, asked = message.safeParse(said).data;
      if (!asked) return tell({ id });
      switch (asked.op) {
        case "stop":
          running.get(asked.call)?.abort();
          running.delete(asked.call);
          return;
        case "shown": return came(onShow);
        case "empty": return known ? onEmpty(asked.left) : came(onLate);
        case "link": {
          // The address of a preview holds the key to an artifact, so it stays in here.
          const link = web(asked.address);
          if (link && !isPreview(link, baseUrl)) onLink(link.href);
          return;
        }
        case "compose": {
          const file = canonicalPreviewPath(asked.file, true);
          return tell({ id, ...file !== null && onCompose(file, asked.target) && { status: 200 } });
        }
        default:
          if (running.size >= most) tell({ id, status: 429 });
          else void answer(asked);
      }
    },

    /** Hands the page a new address, and nothing loads again. Says no to one of another version or for another page. */
    renew({ url, versionId, binding }: Opening["address"]) {
      if (closed || versionId !== address.versionId || binding !== address.binding) return false;
      tell({ renew: url });
      return true;
    },

    /** The page is gone, the person has signed out, or another version takes its place. Nothing comes back after this. */
    close() {
      closed = true;
      clearTimeout(late);
      for (const stop of running.values()) stop.abort();
      running.clear();
    },
  };
}

/** Only the names of the events that the page's host knows, never what the server says with them. */
async function eachEvent({ body }: Awaited<ReturnType<Send>>, tell: (event: string) => void) {
  const reader = body?.getReader();
  let text = "";
  for (let part = await reader?.read(); part && !part.done && text.length <= 4096; part = await reader?.read()) {
    // The names are plain letters. Whatever else there is may come out wrong.
    for (const byte of part.value) text += String.fromCharCode(byte);
    const whole = text.split("\n\n");
    text = whole.pop()!;
    for (const each of whole) {
      const event = /^event: (hello|data|policy|disabled|revoke)$/m.exec(each)?.[1];
      if (event) tell(event);
    }
  }
}
