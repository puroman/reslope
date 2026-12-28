import type { PreviewCommentCommand, PreviewCommentEvent } from "@reslope/contracts/discussions/contracts";
import { act } from "react";

/** What the app has told the server's script for comments in a page that is opened by itself, the last of it at the end. */
export const toScript = () => webView.scripts.flatMap(script => { const text = script.match(/origin:window\.location\.origin,data:(\{.*\})\}\)\)\}catch\{\}void 0$/)?.[1]; return text ? [JSON.parse(text) as PreviewCommentCommand] : []; });
/** What the script says to that, as the app fetches it. */
export const fromScript = (...events: PreviewCommentEvent["event"][]) => act(async () => {
  const { channelId, scope } = toScript().at(-1)!;
  webView.told.onMessage!({ nativeEvent: { data: JSON.stringify(events.map(event => ({ protocol: "artifact-comments", schemaVersion: 1, channelId, scope, event }))) } } as never);
});
export const heading = { kind: "html", schemaVersion: 1, filePath: "index.html", selector: "h1", quote: { exact: "By product" }, viewport: { width: 390, height: 700 } } as const;
/** Where that is in the page. */
export const at = (threadId: string, y = 40) => ({ type: "places" as const, places: [{ threadId, x: 8, y, width: 200, height: 30, edge: 208, seen: true }] });
