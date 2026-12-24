import { createConnections, memoryStores } from "@reslope/connections";
import { readAddress } from "@reslope/connections/check";

let lastId = 0;
/** Kept in memory until the app stores connections on the phone. React Native may lack `crypto.randomUUID()`. */
const connections = createConnections({ ...memoryStores(), createId: () => String(++lastId) });

/** Answers the new connection, or the named problem of an address that cannot be used. It does not call the server. */
export async function addServer(text: string) {
  // The app has no setting for addresses without encryption yet, so nobody could have agreed to one.
  const address = readAddress(text, false);
  return "problem" in address ? address : connections.add(address);
}
