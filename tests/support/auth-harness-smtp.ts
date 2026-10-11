import { createServer, type Socket } from "node:net";

export async function makeStalledSMTP(mode: "implicit_tls" | "starttls") {
  const handshake = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const errors: string[] = [];
  let socket: Socket | undefined;
  const server = createServer((connection) => {
    socket = connection;
    connection.once("close", () => closed.resolve());
    connection.on("error", (error) => {
      errors.push(error.name);
    });
    let upgrading = mode === "implicit_tls";
    let pending = "";
    if (!upgrading) connection.write("220 localhost synthetic SMTP\r\n");
    connection.on("data", (data) => {
      if (upgrading) {
        if (data[0] === 22) handshake.resolve();
        return;
      }
      pending += data.toString("ascii");
      const lines = pending.split("\r\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("EHLO ")) {
          connection.write("250-localhost\r\n250 STARTTLS\r\n");
        } else if (line === "STARTTLS") {
          upgrading = true;
          connection.write("220 Begin TLS\r\n");
        } else {
          handshake.reject(new Error("Unexpected SMTP fixture command"));
          connection.destroy();
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("SMTP fixture did not bind TCP");
  return {
    port: address.port,
    handshake: handshake.promise,
    closed: closed.promise,
    errors,
    cleanup: async () => {
      socket?.destroy();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    },
  };
}
