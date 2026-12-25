import { createConnection } from "node:net";
import { Duplex } from "node:stream";

// Keep the network inactivity timer on the transport even when postgres.js
// replaces all protocol listeners during the TLS upgrade.
export function databaseSocket({ host, port }: { host: string; port: number }, timeout = 35000) {
  const socket = createConnection({ host, port });
  socket.setKeepAlive(true, 60000);
  socket.setTimeout(timeout, () => socket.destroy(new Error("Database network timeout")));
  // postgres.js checks readyState before writing Terminate and ending the stream.
  return Object.defineProperty(Duplex.from({ readable: socket, writable: socket }), "readyState", {
    get: () => socket.readyState,
  });
}
