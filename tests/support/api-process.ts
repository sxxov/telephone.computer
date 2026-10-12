import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { AUTH_TEST_ENV } from "./auth-harness-env";

const ProcessEvent = type({
  event: "string",
  "kind?": "string",
  "port?": "number",
});

export function spawnApi(entrypoint: string, controlDbUrl: string) {
  const child = Bun.spawn([process.execPath, "--no-env-file", entrypoint], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    env: {
      ...AUTH_TEST_ENV,
      PORT: "0",
      // Port 0 on every interface can land on a port another process holds on 127.0.0.1.
      PUBLIC_HOST: "127.0.0.1",
      PRIVATE_PORT: "0",
      MIN_APP_VERSION: "1.2.3",
      SHUTDOWN_GRACE_MS: "2000",
      CONTROL_DB_URL: controlDbUrl,
      TENANT_DB_FILE_ROOT: fileURLToPath(new URL("./tenants/", controlDbUrl)),
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const ports = Promise.withResolvers<{ public: number; private: number }>();
  const observedEvents = new Set<string>();
  const pendingEvents = new Map<
    string,
    ReturnType<typeof Promise.withResolvers<void>>
  >();
  const stderr = new Response(child.stderr).text();
  const lines: string[] = [];
  let publicPort: number | undefined;
  let privatePort: number | undefined;
  const output = readLines(child.stdout, (line) => {
    lines.push(line);
    const event = ProcessEvent.assert(JSON.parse(line));
    if (event.event === "api.listening") {
      if (event.kind === "public") publicPort = event.port;
      if (event.kind === "private") privatePort = event.port;
      if (publicPort !== undefined && privatePort !== undefined)
        ports.resolve({ public: publicPort, private: privatePort });
    }
    observedEvents.add(event.event);
    pendingEvents.get(event.event)?.resolve();
  });
  const exited = Promise.all([child.exited, output, stderr]).then(
    ([code, , errorOutput]) => ({ code, stderr: errorOutput }),
  );
  void exited.then(
    ({ code, stderr }) => {
      const error = new Error(
        `API child exited (${code}) before an expected event: ${stderr}${lines.join("\n")}`,
      );
      ports.reject(error);
      for (const pending of pendingEvents.values()) pending.reject(error);
    },
    (error: unknown) => {
      ports.reject(error);
      for (const pending of pendingEvents.values()) pending.reject(error);
    },
  );
  function waitForEvent(event: string) {
    if (observedEvents.has(event)) return Promise.resolve();
    const pending = Promise.withResolvers<void>();
    pendingEvents.set(event, pending);
    return pending.promise;
  }
  return { child, ports: ports.promise, waitForEvent, exited };
}

export async function readLines(
  stream: ReadableStream<Uint8Array>,
  onLine: r<(line: string) => void>,
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.length > 0) onLine(line);
      if (done) break;
    }
    if (pending.length > 0) onLine(pending);
  } finally {
    reader.releaseLock();
  }
}
