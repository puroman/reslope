import { createConnections, memoryStores } from "@reslope/connections";
import { checkServer as check, readAddress, shortAddress } from "@reslope/connections/check";
import { uuid } from "expo";
import type { Checked } from "@/data";
import { jsonFile } from "@/files";
import { ask } from "@/request";
import { allowsHttp } from "@/settings";

const file = jsonFile("servers.json");

/** The person's servers. Signing in adds one. Its secrets stay in memory until the app uses the phone's secure store. */
export const connections = createConnections({
  store: { read: async () => file.read(), write: async json => file.write(json) },
  secrets: memoryStores().secrets,
  createId: () => uuid.v4(),
});

/** What a server has to offer before the app can do anything with it: a sign-in that comes back to a phone and gives a
    session, and a way to show an artifact. */
const needs = ["app-session", "app-sign-in-phone", "preview-address"];

/** Asks the server at an address as a person typed it whether the app can use it. Nothing is kept. */
export async function checkServer(typed: string): Promise<Checked> {
  const server = readAddress(typed, allowsHttp());
  if ("problem" in server) return server;
  let instance = "";
  const checked = await check(typed, server.allowInsecureHttp, async address => {
    const answer = await ask(server.baseUrl, address);
    instance = answer.body;
    return answer;
  }, needs);
  if ("problem" in checked) return checked;
  // Such a server has everything the app needs, but nobody can sign in. It is told before a browser opens.
  return JSON.parse(instance).signInEnabled ? checked : { problem: "off", address: shortAddress(server) };
}
