import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { AuthHarnessEvent } from "./auth-harness-events";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { readLines } from "./api-process";
import { makeControlDb } from "./control-db-fixture";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { errorFields } from "@server/common/platform/errors";
import type { SendEmailPayload } from "@server/common/jobs/kinds";
import { createAuthHttpClient } from "./auth-http-client";

const LogEvent = type({ event: "string" });
const TransportFailure = type({ code: "'ConnectionRefused' | 'ECONNRESET'" });

export async function spawnAuthApi(
  options: r<{ failures?: number; capacity?: number }> = {},
) {
  const fixture = await makeControlDb();
  let launched: ReturnType<typeof launchAuthApi> | undefined;
  let client: ReturnType<typeof createAuthHttpClient> | undefined;
  try {
    await migrateControlDb(fixture.control.db);
    const process = launchAuthApi(fixture.url, options);
    launched = process;
    const origin = await process.ready;
    const ca = await Bun.file(
      fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
    ).text();
    const http = createAuthHttpClient(ca);
    client = http;
    return {
      ...fixture,
      ...process,
      origin,
      request: createAuthRequest(origin, http.request),
      newSession: () => createAuthRequest(origin, http.request),
      cleanup: async () => {
        try {
          http.close();
          await process.stop();
        } finally {
          await fixture.cleanup();
        }
      },
    };
  } catch (error) {
    try {
      client?.close();
      await launched?.stop();
    } finally {
      await fixture.cleanup();
    }
    throw error;
  }
}

export function createAuthRequest(
  origin: string,
  send: r<ReturnType<typeof createAuthHttpClient>["request"]>,
) {
  const cookies = new Map<string, string>();
  return async (
    path: string,
    body?: r<Record<string, unknown>>,
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  ) => {
    try {
      const response = await send(new URL(path, origin), {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: {
          [APP_VERSION_HEADER]: "1.2.3",
          Origin: origin,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          Cookie: Array.from(
            cookies,
            ([name, value]) => `${name}=${value}`,
          ).join("; "),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      for (const header of response.headers.getSetCookie()) {
        const pair = header.split(";", 1)[0]!;
        const separator = pair.indexOf("=");
        cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
      }
      return response;
    } catch (error) {
      // URLs may contain credentials; retain only the safe error classification.
      const transport = TransportFailure(error);
      throw new Error("Auth fixture HTTP transport failed", {
        cause: {
          ...errorFields(error),
          ...(transport instanceof type.errors ? {} : { code: transport.code }),
        },
      });
    }
  };
}

class AuthEvents {
  readonly ready = Promise.withResolvers<string>();
  readonly lines: string[] = [];
  readonly #mail: SendEmailPayload[] = [];
  readonly #waitingMail: ReturnType<
    typeof Promise.withResolvers<SendEmailPayload>
  >[] = [];
  readonly #counts = new Map<string, number>();
  readonly #waitingLogs = new Map<
    string,
    ReturnType<typeof Promise.withResolvers<void>>
  >();
  #failure: Error | undefined;

  receive(message: unknown) {
    const event = AuthHarnessEvent(message);
    if (event instanceof type.errors)
      throw new Error("Invalid auth harness event");
    if (event.event === "ready") {
      this.ready.resolve(`https://127.0.0.1:${event.port}`);
    } else {
      const pending = this.#waitingMail.shift();
      if (pending === undefined) this.#mail.push(event.payload);
      else pending.resolve(event.payload);
    }
  }

  log(line: string) {
    this.lines.push(line);
    const event = LogEvent.assert(JSON.parse(line)).event;
    const count = (this.#counts.get(event) ?? 0) + 1;
    this.#counts.set(event, count);
    this.#waitingLogs.get(`${event}:${count}`)?.resolve();
  }

  finish() {
    const error = new Error("Auth API fixture exited before an expected event");
    this.#failure = error;
    this.ready.reject(error);
    for (const pending of this.#waitingMail) pending.reject(error);
    for (const pending of this.#waitingLogs.values()) pending.reject(error);
  }

  nextMail() {
    if (this.#failure !== undefined) return Promise.reject(this.#failure);
    const captured = this.#mail.shift();
    if (captured !== undefined) return Promise.resolve(captured);
    const pending = Promise.withResolvers<SendEmailPayload>();
    this.#waitingMail.push(pending);
    return pending.promise;
  }

  waitForLog(event: string, count: number) {
    if (this.#failure !== undefined) return Promise.reject(this.#failure);
    if ((this.#counts.get(event) ?? 0) >= count) return Promise.resolve();
    const pending = Promise.withResolvers<void>();
    this.#waitingLogs.set(`${event}:${count}`, pending);
    return pending.promise;
  }
}

function launchAuthApi(
  url: string,
  options: r<{ failures?: number; capacity?: number }>,
) {
  const events = new AuthEvents();
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./auth-harness.ts", import.meta.url)),
      String(options.failures ?? 0),
      String(options.capacity ?? 100),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {
        ...AUTH_TEST_ENV,
        PORT: "0",
        PRIVATE_PORT: "0",
        MIN_APP_VERSION: "1.2.3",
        SHUTDOWN_GRACE_MS: "1000",
        CONTROL_DB_URL: url,
        TENANT_DB_FILE_ROOT: fileURLToPath(new URL("./tenants/", url)),
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ipc(message: unknown) {
        events.receive(message);
      },
    },
  );
  const output = readLines(child.stdout, (line) => events.log(line));
  const stderr = new Response(child.stderr).text();
  const exited = Promise.all([child.exited, output, stderr]).then(
    () => {
      events.finish();
      return true;
    },
    () => {
      events.finish();
      return false;
    },
  );
  return {
    lines: events.lines,
    ready: events.ready.promise,
    nextMail: () => events.nextMail(),
    waitForLog: (event: string, count: number) =>
      events.waitForLog(event, count),
    stop: async () => {
      if (child.exitCode === null) child.kill("SIGTERM");
      const code = await child.exited;
      const complete = await exited;
      await Promise.allSettled([output, stderr]);
      if (code !== 0) throw new Error("Auth API fixture exited unsuccessfully");
      if (!complete) throw new Error("Auth API fixture output failed");
    },
    advance: (ms: number) => child.send({ kind: "advance", ms }),
  };
}
