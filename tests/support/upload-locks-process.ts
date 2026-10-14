import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { readLines } from "./api-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { createAuthRequest } from "./auth-harness-process";
import { createAuthHttpClient } from "./auth-http-client";
import { makeControlDb } from "./control-db-fixture";
import { seedDevicesContext } from "./devices-fixture";
import { GROUP_PASSWORD } from "./groups-fixture";
import {
  UploadLocksEvent,
  type UploadLocksCommand,
} from "./upload-locks-events";

const LogEvent = type({ event: "string" });
type Ready = Extract<UploadLocksEvent, { event: "api_ready" | "caller_ready" }>;
type Reply = Extract<UploadLocksEvent, { event: "response" | "advanced" }>;
type Command =
  | Omit<Extract<UploadLocksCommand, { kind: "advance" }>, "id">
  | Omit<Extract<UploadLocksCommand, { kind: "request" }>, "id">;

class ProcessEvents {
  readonly ready = Promise.withResolvers<Ready>();
  readonly lines: string[] = [];
  readonly logged = new EventTarget();
  readonly #pending = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<Reply>>
  >();
  #failure: Error | undefined;

  receive(message: unknown) {
    const event = UploadLocksEvent.assert(message);
    if (event.event === "api_ready" || event.event === "caller_ready")
      this.ready.resolve(event);
    else {
      const pending = this.#pending.get(event.id);
      if (pending === undefined)
        throw new Error("Unexpected upload-lock fixture reply");
      this.#pending.delete(event.id);
      pending.resolve(event);
    }
  }

  wait(id: number) {
    if (this.#failure !== undefined) return Promise.reject(this.#failure);
    const pending = Promise.withResolvers<Reply>();
    this.#pending.set(id, pending);
    return pending.promise;
  }

  finish(error: r<Error>) {
    this.#failure = error;
    this.ready.reject(error);
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }
}

function launch(
  entrypoint: string,
  args: readonly string[],
  env: r<Record<string, string>>,
) {
  const events = new ProcessEvents();
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL(entrypoint, import.meta.url)),
      ...args,
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ipc: (message: unknown) => events.receive(message),
    },
  );
  const output = readLines(child.stdout, (line) => {
    LogEvent.assert(JSON.parse(line));
    events.lines.push(line);
    events.logged.dispatchEvent(new Event("line"));
  });
  const stderr = new Response(child.stderr).text();
  const drained = Promise.allSettled([output, stderr]);
  void child.exited.then((code) =>
    events.finish(new Error(`Upload-lock fixture exited (${code})`)),
  );
  let sequence = 0;
  /** Resolves once the child has logged `event`. */
  const logs = (event: string) =>
    new Promise<void>((resolve) => {
      const seen = () =>
        events.lines.some(
          (line) => LogEvent.assert(JSON.parse(line)).event === event,
        );
      if (seen()) return resolve();
      const check = () => {
        if (!seen()) return;
        events.logged.removeEventListener("line", check);
        resolve();
      };
      events.logged.addEventListener("line", check);
    });
  return {
    ready: events.ready.promise,
    lines: events.lines,
    logs,
    command: async (command: r<Command>) => {
      const id = sequence++;
      const reply = events.wait(id);
      child.send({ ...command, id });
      return reply;
    },
    stop: async () => {
      if (child.exitCode === null) child.kill("SIGTERM");
      const code = await child.exited;
      const readers = await drained;
      for (const reader of readers) {
        if (reader.status === "rejected")
          throw new Error("Upload-lock fixture stream failed", {
            cause: reader.reason,
          });
      }
      const errors = readers[1];
      if (errors.status === "fulfilled" && errors.value !== "")
        throw new Error(
          `Upload-lock fixture ${entrypoint} stderr: ${errors.value}`,
        );
      if (code !== 0)
        throw new Error(`Upload-lock fixture exited unsuccessfully (${code})`);
    },
  };
}

export async function spawnUploadLocksApi(
  chatCount = 2,
  extraEnv: r<Record<string, string>> = {},
) {
  const fixture = await makeControlDb();
  let api: ReturnType<typeof launch> | undefined;
  let client: ReturnType<typeof createAuthHttpClient> | undefined;
  try {
    await migrateControlDb(fixture.control.db);
    const context = await seedDevicesContext(fixture.control, 1000, {
      chatCount,
      sessionCount: 0,
    });
    const launched = launch("./upload-locks-api.ts", [], {
      ...AUTH_TEST_ENV,
      PORT: "0",
      PRIVATE_PORT: "0",
      MIN_APP_VERSION: "1.2.3",
      SHUTDOWN_GRACE_MS: "1000",
      CONTROL_DB_URL: fixture.url,
      TENANT_DB_FILE_ROOT: fileURLToPath(new URL("./tenants/", fixture.url)),
      ...extraEnv,
    });
    api = launched;
    const ready = await launched.ready;
    if (ready.event !== "api_ready")
      throw new Error("Unexpected API readiness event");
    const origin = `https://127.0.0.1:${ready.port}`;
    const http = createAuthHttpClient(
      await Bun.file(
        fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
      ).text(),
    );
    client = http;
    return {
      ...fixture,
      ...context,
      ...makeApiFixture(context, launched, http, origin),
      cleanup: async () => {
        try {
          http.close();
          await launched.stop();
        } finally {
          await fixture.cleanup();
        }
      },
    };
  } catch (error) {
    try {
      client?.close();
      await api?.stop();
    } finally {
      await fixture.cleanup();
    }
    throw error;
  }
}

function makeApiFixture(
  context: r<Awaited<ReturnType<typeof seedDevicesContext>>>,
  api: r<Pick<ReturnType<typeof launch>, "command" | "lines" | "logs">>,
  http: r<ReturnType<typeof createAuthHttpClient>>,
  origin: string,
) {
  return {
    origin,
    lines: api.lines,
    logs: api.logs,
    anonymous: createAuthRequest(origin, http.request),
    session: async (userIndex = 0) => {
      const request = createAuthRequest(origin, http.request);
      const response = await request("/api/auth/sign-in/email", {
        email: context.users[userIndex]!.email,
        password: GROUP_PASSWORD,
      });
      if (response.status !== 200)
        throw new Error("Upload-lock fixture signin failed");
      await response.arrayBuffer();
      return request;
    },
    advance: async (ms: number) => {
      const event = await api.command({ kind: "advance", ms });
      if (event.event !== "advanced") throw new Error("Unexpected clock reply");
      return event.now;
    },
  };
}

export async function spawnUploadLocksCaller(
  origin: string,
  email: string,
  installationId: string,
) {
  const caller = launch(
    "./upload-locks-caller.ts",
    [origin, email, installationId],
    AUTH_TEST_ENV,
  );
  try {
    const ready = await caller.ready;
    if (ready.event !== "caller_ready")
      throw new Error("Unexpected caller readiness event");
    return {
      ...caller,
      deviceId: ready.deviceId,
      pid: ready.pid,
      request: async (
        chatKey: string,
        method: "POST" | "PUT" | "DELETE",
        generation?: number,
      ) => {
        const event = await caller.command({
          kind: "request",
          chatKey,
          method,
          ...(generation === undefined ? {} : { generation }),
        });
        if (event.event !== "response")
          throw new Error("Unexpected HTTP caller reply");
        return event;
      },
    };
  } catch (error) {
    await caller.stop();
    throw error;
  }
}
