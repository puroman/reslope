import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useCoverSettings } from "../src/cover-settings.ts";
import { DataProvider, type Library } from "../src/data.ts";
import { useIllustratedCovers } from "../src/parts/cover-preference.ts";
import { sampleData, studio, team } from "../src/samples/data.ts";
import { Settings } from "../src/screens/settings.tsx";

const original = phone.fetch;
const host = document.createElement("div");
const root = createRoot(host);
afterEach(async () => {
  await act(async () => root.unmount());
  phone.full = false;
  phone.fetch = original;
  phone.files.clear();
});

function Card({ library, offline }: { library: Library; offline?: boolean }) {
  const enabled = useIllustratedCovers(library);
  return offline ? <span data-offline={library.id}>{String(enabled)}</span> : <output>{String(enabled)}</output>;
}
const other = { ...team, id: "other" };
function Screen({ current, libraries = [team, studio, other] }: { current: Library; libraries?: Library[] }) {
  const accounts = { current, libraries };
  const coverSettings = useCoverSettings(accounts, false);
  return <DataProvider value={{ ...sampleData, accounts, coverSettings, allowsHttp: false, setAllowsHttp() {}, openLibrary() {} }}>
    <Settings onAccount={() => {}} onAddServer={() => {}} onLicenses={() => {}} />
    <Card library={current} /><Card library={current} />
    {libraries.map(library => <Card key={library.id} library={library} offline />)}
  </DataProvider>;
}

it("reads one policy for all cards, remembers it offline and keeps choices apart across accounts and servers", async () => {
  const requests: string[] = [];
  let allowed: boolean | undefined, offline = false;
  phone.fetch = async (url, init) => {
    requests.push(url);
    assert.equal(init.credentials, "omit");
    if (offline) throw new Error("Offline");
    return Response.json({ displayName: "Library", illustratedCovers: allowed });
  };
  const show = (current: Library) => act(async () => { root.render(<Screen current={current} />); });
  const toggle = () => [...host.querySelectorAll<HTMLElement>('[role="switch"]')].find(each => each.textContent === "Illustrated covers");
  const check = (on: boolean) => assert.deepEqual([...host.querySelectorAll("output")].map(each => each.textContent), [String(on), String(on)]);
  await show(team);
  check(true);
  await act(async () => toggle()!.click());
  check(false);
  assert.deepEqual(requests, [team.baseUrl + "/api/v1/instance"]);
  await show(other);
  check(true);
  allowed = false;
  await show(studio);
  check(false);
  assert.equal(toggle(), undefined);
  assert.match(host.textContent!, /administrator/);
  offline = true;
  // Start the app again without a network connection.
  await act(async () => root.render(null));
  await show(team);
  check(false);
  await show(other);
  check(true);
  // The Offline screen mixes servers and accounts, regardless of which one is active.
  const rows = () => Object.fromEntries([...host.querySelectorAll("[data-offline]")].map(each => [each.getAttribute("data-offline"), each.textContent]));
  assert.deepEqual(rows(), { [team.id]: "false", [other.id]: "true", [studio.id]: "false" });
  await show(studio);
  check(false);
  assert.deepEqual(rows(), { [team.id]: "false", [other.id]: "true", [studio.id]: "false" });
  offline = false;
  allowed = true;
  await show(team);
  check(false);
  await act(async () => toggle()!.click());
  check(true);
  await show(studio);
  check(true);

  // A full phone still honors the switch, and warns that the choice could not be kept.
  phone.full = true;
  await act(async () => toggle()!.click());
  check(false);
  assert.match(host.textContent!, /until you close/);
  await show(team);
  assert.doesNotMatch(host.textContent!, /until you close/);
  check(true);
  await show(studio);
  check(false);

  // An old permission must not return after a failed write, even offline.
  allowed = false;
  await show(team);
  check(false);
  phone.full = false;
  offline = true;
  await act(async () => root.render(null));
  await show(team);
  check(false);

  // Forget the choice on removal, keeping a shared server policy until its last account goes.
  offline = false;
  allowed = true;
  await show(other);
  await show(team);
  await act(async () => toggle()!.click());
  check(false);
  await show(studio);
  check(true);
  offline = true;
  await act(async () => root.render(<Screen current={other} libraries={[other]} />));
  check(true);
  await show(team);
  check(true);
  await show(studio);
  check(false);
  assert.match(host.textContent!, /Connect to this server/);
});
