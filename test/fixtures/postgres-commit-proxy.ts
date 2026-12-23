import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

export async function postgresCommitProxy(database: URL) {
  const sockets = new Set<Socket>();
  let armed = false;
  let droppedCommits = 0;
  const server = createServer(client => {
    const upstream = connect(Number(database.port), database.hostname);
    let pending = Buffer.alloc(0);
    for (const socket of [client, upstream]) {
      socket.setNoDelay(true);
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }

    client.pipe(upstream);
    upstream.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 5) {
        const end = 1 + pending.readUInt32BE(1);
        if (pending.length < end) break;
        if (armed && pending[0] === 0x43 && pending.toString("ascii", 5, end) === "COMMIT\0") {
          armed = false;
          droppedCommits++;
          client.destroy();
          upstream.destroy();
          return;
        }
        client.write(pending.subarray(0, end));
        pending = pending.subarray(end);
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const url = new URL(database);
  url.port = String((server.address() as AddressInfo).port);
  return {
    url: url.href,
    dropNextCommit() { armed = true; },
    dropConnections() { for (const socket of sockets) socket.destroy(); },
    get droppedCommits() { return droppedCommits; },
    async close() {
      const closed = once(server, "close");
      server.close();
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
