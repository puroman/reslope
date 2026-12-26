import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ARTIFACT_REFRESH_EVENT } from "@reslope/ui/reader/artifact-refresh";
import SiteVersionWatcher from "@reslope/ui/reader/site-version-watcher";
import { FixtureLocale } from "./ui-locale";

type Controls = {
  announce(versionId: string, versionNumber?: number): void;
  endStream(): void;
  renderVersion(id: string): void;
  setAutomatic(enabled: boolean): void;
  setQuiet(quiet: boolean): void;
  asked: unknown[];
  refreshes: number;
  blocked: boolean;
};

declare global {
  interface Window { watcherFixture: Controls }
}

let subscription: Feed;
class Feed extends EventTarget {
  static CLOSED = 2;
  readyState = 1;
  onerror: (() => void) | null = null;
  constructor() {
    super();
    subscription = this;
    setTimeout(() => this.dispatchEvent(new Event("hello")), 0);
  }
  send(versionId: string, versionNumber?: number) {
    const data = JSON.stringify({ versionId, versionNumber });
    this.dispatchEvent(new MessageEvent("version", { data }));
  }
  close() { this.readyState = Feed.CLOSED; }
}
Object.assign(window, { EventSource: Feed });

function Reader() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, renderVersion] = useState("v1");
  const [quiet, setQuiet] = useState(false);
  const [automatic, setAutomatic] = useState(() => !location.search.includes("reader"));

  useEffect(() => {
    const controls: Controls = {
      renderVersion, setAutomatic, setQuiet, asked: [], refreshes: 0, blocked: false,
      announce(id, number) { subscription.send(id, number); },
      endStream() {
        subscription.close();
        subscription.onerror?.();
      },
    };
    window.watcherFixture = controls;
    function record(event: Event) {
      controls.asked.push((event as CustomEvent).detail);
      controls.refreshes++;
      if (controls.blocked) event.preventDefault();
    }
    window.addEventListener(ARTIFACT_REFRESH_EVENT, record);
    return () => window.removeEventListener(ARTIFACT_REFRESH_EVENT, record);
  }, []);

  return (
    <FixtureLocale locale="en">
      <button id="outside">Outside the notice</button>
      <iframe title="Artifact preview" className="fs-frame" sandbox="allow-scripts" ref={frame}
        style={{ top: 80, height: 400 }} src="/api/preview/fixture/" />
      <SiteVersionWatcher frameRef={frame} slug="fixture" autoRefresh={automatic} quiet={quiet} versionId={shown} />
    </FixtureLocale>
  );
}

createRoot(document.getElementById("root")!).render(<Reader />);
