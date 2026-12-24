import { createConnections, memoryStores } from "@reslope/connections";

let lastId = 0;
/** Kept in memory until the app stores connections on the phone. React Native may lack `crypto.randomUUID()`. */
const connections = createConnections({ ...memoryStores(), createId: () => String(++lastId) });

/** People type a bare name, as in a browser. Rejects an address that no server can have, without calling it. */
export const addServer = (address: string) =>
  connections.add({ baseUrl: /^https?:\/\//i.test(address) ? address : `https://${address}` });
