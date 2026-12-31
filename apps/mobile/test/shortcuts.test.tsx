import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { DataProvider, type Artifact, type Data } from "../src/data.ts";
import { ArtifactCard, ArtifactRow, PinnedCard } from "../src/parts/artifact-card.tsx";
import { coverQueue } from "../src/parts/cover-queue.ts";
import { ShortcutProvider } from "../src/parts/shortcut-provider.tsx";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { Shortcut } from "../src/screens/shortcut.tsx";
import type { Choice, Destination, Source } from "../src/shortcuts.ts";

const artifact: Artifact = { slug: "sample", kind: "single", own: true, title: "Private test", pinned: false, official: true, page: "/s/sample?version=v3", updatedAt: 1 };
const calls: [Source, Choice][] = [], requests: string[] = [];
const current = { libraries: [team, studio], current: studio };
const ready = { state: "read", library: team, slug: artifact.slug, siteId: "site1", versionId: "current", title: artifact.title } as const;
const noop = () => {};
const submit = async (source: Source, choice: Choice) => { calls.push([source, choice]); return { registered: "Reslope · 410A33" }; };
const world: Data = {
  ...sampleData, accounts: current, allowsHttp: false, setAllowsHttp: noop, openLibrary: noop,
  readArtifacts: async () => { throw new Error("Reading a shortcut should never require a feed"); },
  previewAddress: async (library, slug, _signal, which) => {
    requests.push([library.id, slug, which.version || "latest"].join("/"));
    return { ok: true, address: { artifactId: "site1", versionId: "current", url: team.baseUrl + "/api/preview/id~key/", binding: "binding", expiresAt: Date.now() + 600_000 } };
  },
};
let root: Root;
const draw = (children: ReactNode, data = world) => act(async () => {
  root.render(<DataProvider value={data}><ShortcutProvider submit={submit}>{children}</ShortcutProvider></DataProvider>);
});
const launch = (next: () => Promise<Destination>) => <Shortcut resolve={next} onBack={noop} onCopies={noop} />;
const named = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].findLast(button =>
  button.getAttribute("aria-label")?.split(", ")[0] === label || button.textContent === label);
const press = (label: string) => act(async () => { assert.ok(named(label), label + " among " + [...document.querySelectorAll("[aria-label]")].map(e => e.getAttribute("aria-label")).join("|")); named(label)!.click(); });
const text = () => document.body.textContent!;
beforeEach(() => {
  Platform.OS = "ios";
  calls.length = requests.length = 0;
  root = createRoot(document.body.appendChild(document.createElement("main")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

for (const Card of [ArtifactCard, PinnedCard, ArtifactRow]) it("offers a shortcut independently of pin and share in " + (Card.displayName || "the library"), async () => {
  const unexpected = () => assert.fail("Shortcut used another card action");
  await draw(<Card library={team} artifact={artifact} first last round={1} queue={coverQueue()} onPress={unexpected} onPin={unexpected} onShare={unexpected} />);
  const card = Object.entries(cardActions).find(([title]) => title.startsWith(artifact.title))![1];
  assert.ok(card.names.includes("Add to Home Screen"));
  await act(async () => card.choose("Add to Home Screen"));
  await press("Cancel");
  assert.equal(calls.length, 0);
  await act(async () => card.choose("Add to Home Screen"));
  await press("Prepare shortcut");
  assert.deepEqual(calls, [[{ title: artifact.title, library: team, slug: artifact.slug }, { title: "Reslope", icon: "reslope", personalized: false }]]);
  assert.match(text(), /410A33/);
});

it("opens the reader in the originating account, offers its own menu and removes it immediately on sign-out", async () => {
  const child = launch(async () => ready);
  await draw(child);
  assert.deepEqual(requests, [team.id + "/sample/latest"]);
  await act(async () => {
    webView.told.onLoadStart!({} as never);
    webView.told.onLoadProgress!({ nativeEvent: { progress: 1 } } as never);
    (webView.told as { onPageEdges: (event: object) => void }).onPageEdges({ nativeEvent: { top: "#ffffff", bottom: "#ffffff" } });
  });
  await press("Full screen");
  await press("Show controls");
  await press("More");
  await press("Add to Home Screen");
  await press("Prepare shortcut");
  assert.equal(calls[0]![0].siteId, "site1");
  await draw(child, { ...world, accounts: { libraries: [studio], current: studio } });
  assert.equal(document.querySelector("iframe"), null);
  assert.doesNotMatch(text(), /Private test|410A33/);
});

it("never renders an artifact that took over the slug", async () => {
  await draw(launch(async () => ({ ...ready, siteId: "another" })));
  assert.equal(document.querySelector("iframe"), null);
  assert.match(text(), /Can’t open shortcut/);
  assert.doesNotMatch(text(), /Private test|@/);
});

it("keeps failure states neutral, then retries in place", async () => {
  let count = 0;
  await draw(launch(async () => ++count === 1 ? { state: "retry" } : ready));
  assert.doesNotMatch(text(), /Private test/);
  await press("Try again");
  assert.equal(count, 2);
  assert.deepEqual(requests, [team.id + "/sample/latest"]);
});

it("lets the user sign in again if the first account cannot open this shortcut", async () => {
  let attempts = 0;
  await draw(launch(async () => attempts < 2 ? { state: "sign-in", server: team.baseUrl } : ready), {
    ...world,
    checkServer: async address => ({ found: { name: team.name, baseUrl: address, allowInsecureHttp: false } }),
    signIn: () => ({
      open: async () => { attempts++; return { ok: true }; },
      cancel: noop,
    }),
  });
  await press("Sign in");
  assert.equal(requests.length, 0);
  assert.doesNotMatch(text(), /Private test/);
  assert.match(text(), /different account/i);
  await press("Sign in");
  assert.equal(attempts, 2);
  assert.deepEqual(requests, [team.id + "/sample/latest"]);
});

it("checks the binding after sign-in and ignores the previous pending launch", async () => {
  let late!: (target: Destination) => void;
  await draw(launch(() => new Promise(resolve => { late = resolve; })));
  let count = 0;
  await draw(launch(async () => ++count === 1 ? { state: "sign-in", server: team.baseUrl, again: team } : ready), {
    ...world,
    checkServer: async address => ({ found: { name: team.name, baseUrl: address, allowInsecureHttp: false } }),
    signIn: (server, id) => {
      assert.equal(server.baseUrl, team.baseUrl);
      assert.equal(id, team.id);
      return { open: async () => ({ ok: true }), cancel: noop };
    },
  });
  await act(async () => late(ready));
  assert.equal(requests.length, 0);
  assert.doesNotMatch(text(), /Private test/);
  await press("Sign in");
  assert.equal(count, 2);
  assert.deepEqual(requests, [team.id + "/sample/latest"]);
});
