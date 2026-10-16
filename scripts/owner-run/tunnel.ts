import { createWriteStream, openSync } from "node:fs";
import { join } from "node:path";
import { readLines } from "../../tests/support/api-process";

// The relay's public HTTPS origin for the owner's real-WhatsApp run (C121): a Cloudflare quick tunnel
// (`cloudflared`, no account) to the relay on this Mac. WhatsApp's servers are given `<origin>/push/<token>` as
// the web push endpoint and POST there; only the relay's public listener is exposed.

const ORIGIN_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
/** A quick tunnel is up in seconds; this is the wait before the run is reported as unable to expose the relay. */
const TUNNEL_START_TIMEOUT_MS = 60_000;
/** A new hostname can take a moment to resolve and route from this machine. */
const REACHABLE_TIMEOUT_MS = 180_000;
const REACHABLE_RETRY_MS = 2_000;
const PROBE_TIMEOUT_MS = 5_000;

/** The tunnel's origin in one line of cloudflared's output, if the line names it. */
function tunnelOriginIn(line: string): string | undefined {
  return ORIGIN_PATTERN.exec(line)?.[0];
}

/**
 * Starts `cloudflared tunnel --url http://127.0.0.1:<port>` and resolves with its HTTPS origin once cloudflared
 * prints it. Its log goes to `<root>/tunnel.log`.
 */
export async function startTunnel(root: string, port: number) {
  const child = Bun.spawn(
    [
      "cloudflared",
      "tunnel",
      "--no-autoupdate",
      "--url",
      `http://127.0.0.1:${port}`,
    ],
    {
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      stdout: openSync(join(root, "tunnel-stdout.log"), "a"),
      stderr: "pipe",
    },
  );
  const origin = Promise.withResolvers<string>();
  const log = createWriteStream(join(root, "tunnel.log"), { flags: "a" });
  void readLines(child.stderr, (line) => {
    log.write(`${line}\n`);
    const found = tunnelOriginIn(line);
    if (found !== undefined) origin.resolve(found);
  }).finally(() => log.end());
  void child.exited.then((code) =>
    origin.reject(new Error(`cloudflared exited (${code}); see ${root}`)),
  );
  const timer = setTimeout(
    () =>
      origin.reject(
        new Error(
          `cloudflared printed no tunnel origin in ${TUNNEL_START_TIMEOUT_MS / 1000} s; see ${root}/tunnel.log`,
        ),
      ),
    TUNNEL_START_TIMEOUT_MS,
  );
  try {
    return { child, origin: await origin.promise };
  } finally {
    clearTimeout(timer);
  }
}

/** Waits until the relay answers `/health` through the tunnel, and returns how long that took. */
export async function waitReachable(origin: string): Promise<number> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < REACHABLE_TIMEOUT_MS) {
    try {
      const response = await fetch(`${origin}/health`, {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (response.ok) return Date.now() - startedAt;
    } catch (error) {
      // The hostname may not resolve or route yet; only a failed request is retried.
      if (!(error instanceof Error)) throw error;
    }
    await Bun.sleep(REACHABLE_RETRY_MS);
  }
  throw new Error(`${origin} did not reach the relay in time`);
}
