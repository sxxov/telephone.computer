import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";
import { createAuthHttpClient } from "./auth-http-client";
import { createAuthRequest } from "./auth-harness-process";
import { errorFields } from "@server/common/platform/errors";

const Log = type({
  event: "string",
  "jobId?": "string",
  "kind?": "string",
  "state?": "string",
  "code?": "string",
});
type Log = typeof Log.infer;
type ProvisioningOptions = {
  url: string;
  root: string;
  platform: string;
  now: number;
  capacity: number;
  maxAttempts: number;
  migrationFault: boolean;
  readyWaitMs?: number;
};

class ProvisionEvents {
  readonly lines: string[] = [];
  readonly records: Log[] = [];
  readonly changed = new EventTarget();
  readonly ready = Promise.withResolvers<string>();
  failure: Error | undefined;
  fail(error: r<Error>) {
    this.failure = error;
    this.ready.reject(error);
    this.changed.dispatchEvent(new Event("changed"));
  }
  log(line: string) {
    this.lines.push(line);
    this.records.push(Log.assert(JSON.parse(line)));
    this.changed.dispatchEvent(new Event("changed"));
  }
  wait(matches: r<(records: readonly Log[]) => boolean>, signal: AbortSignal) {
    signal.throwIfAborted();
    const result = Promise.withResolvers<void>();
    const check = () => {
      if (this.failure !== undefined) result.reject(this.failure);
      else if (matches(this.records)) result.resolve();
    };
    const abort = () => result.reject(signal.reason);
    this.changed.addEventListener("changed", check);
    signal.addEventListener("abort", abort, { once: true });
    check();
    return result.promise.finally(() => {
      this.changed.removeEventListener("changed", check);
      signal.removeEventListener("abort", abort);
    });
  }
}

function launchProvisioningApi(
  input: r<ProvisioningOptions>,
  events: wr<ProvisionEvents>,
) {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./provisioning-harness.ts", import.meta.url)),
      JSON.stringify(input),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {},
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      ipc(message: unknown) {
        const ready = type({ event: "'ready'", port: "number" }).assert(
          message,
        );
        events.ready.resolve(`https://127.0.0.1:${ready.port}`);
      },
    },
  );
  const failOutput = (error: unknown) => {
    const failure = new Error("Provisioning API output failed", {
      cause: errorFields(error),
    });
    events.failure = failure;
    events.ready.reject(failure);
    events.changed.dispatchEvent(new Event("changed"));
    if (child.exitCode === null) child.kill("SIGKILL");
    throw failure;
  };
  const output = readLines(child.stdout, (line) => events.log(line)).catch(
    failOutput,
  );
  const stderr = new Response(child.stderr).text().catch(failOutput);
  const exited = Promise.allSettled([child.exited, output, stderr]).then(
    ([native, parsed, errors]) => {
      if (parsed.status === "rejected") throw parsed.reason;
      if (errors.status === "rejected") throw errors.reason;
      if (native.status === "rejected") throw native.reason;
      events.fail(new Error(`Provisioning API exited (${native.value})`));
      return { code: native.value, stderr: errors.value };
    },
  );
  // Startup can fail before the caller receives this lifecycle promise.
  void exited.catch((error: unknown) =>
    events.fail(
      events.failure ??
        new Error("Provisioning API lifecycle failed", {
          cause: errorFields(error),
        }),
    ),
  );
  return { child, exited };
}

export async function spawnProvisioningApi(input: r<ProvisioningOptions>) {
  const events = new ProvisionEvents();
  const { child, exited } = launchProvisioningApi(input, events);
  let client: ReturnType<typeof createAuthHttpClient> | undefined;
  let expectedKill = false;
  try {
    const origin = await events.ready.promise;
    const ca = await Bun.file(
      fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
    ).text();
    const http = createAuthHttpClient(ca);
    client = http;
    return {
      origin,
      child,
      exited,
      get lines(): readonly string[] {
        return events.lines;
      },
      newSession: () => createAuthRequest(origin, http.request),
      wait: (matches: r<(records: readonly Log[]) => boolean>) =>
        events.wait(matches, AbortSignal.timeout(10_000)),
      tick: (now: number) => child.send({ now }),
      stop: async (kill = false) => {
        if (kill) expectedKill = true;
        http.close();
        if (child.exitCode === null) child.kill(kill ? "SIGKILL" : "SIGTERM");
        await child.exited;
        const result = await exited;
        if (result.code !== (expectedKill ? 137 : 0))
          throw new Error(
            `Provisioning API exited unexpectedly (${result.code})`,
          );
        if (result.stderr !== "")
          throw new Error("Provisioning API wrote unexpected stderr");
        return result;
      },
    };
  } catch (error) {
    client?.close();
    if (child.exitCode === null) child.kill("SIGKILL");
    await Promise.allSettled([child.exited, exited]);
    throw error;
  }
}
