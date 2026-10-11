import { fileURLToPath } from "node:url";
import { createAuthHttpClient } from "./auth-http-client";

export async function makeAuthHttpFixture(
  fetch: r<(request: Request) => Response | Promise<Response>>,
) {
  const ca = await Bun.file(
    fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
  ).text();
  const client = createAuthHttpClient(ca);
  try {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: {
        cert: Bun.file(
          fileURLToPath(
            new URL("./auth-tls/localhost-cert.pem", import.meta.url),
          ),
        ),
        key: Bun.file(
          fileURLToPath(
            new URL("./auth-tls/localhost-key.pem", import.meta.url),
          ),
        ),
      },
      fetch,
    });
    return {
      client,
      url: (path: string) => new URL(path, `https://127.0.0.1:${server.port}`),
      cleanup: async () => {
        client.close();
        await server.stop(true);
      },
    };
  } catch (error) {
    client.close();
    throw error;
  }
}
