import type { SendEmailPayload } from "@server/common/jobs/kinds";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import {
  ClusterEvent,
  type ClusterCommand,
  type KillPoint,
} from "./api-cluster-events";
import { readLines } from "./api-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";

const LogLine = type({
  event: "string",
  "state?": "string",
  "jobId?": "string",
  "count?": "number",
});
type Command =
  | Omit<Extract<ClusterCommand, { kind: "tick" }>, "id">
  | Omit<Extract<ClusterCommand, { kind: "arm_mail" }>, "id">;
type ReplicaHooks = {
  mail: (payload: r<SendEmailPayload>) => void;
  paused: (replica: r<ClusterReplica>, point: KillPoint, calls: number) => void;
};
export type ReplicaOptions = {
  url: string;
  root: string;
  slot: number;
  seed: number;
  now: number;
  leaseMs: number;
  lockTtlMs: number;
};

// One API process of the cluster, observed through IPC and its JSON log stream.
export class ClusterReplica {
  readonly slot: number;
  readonly ready: Promise<number>;
  readonly lines: string[] = [];
  readonly claimed = new Set<string>();
  readonly exited: Promise<{ code: number; stderr: string }>;
  #alive = true;
  #sequence = 0;
  #marker: number | undefined;
  #failure: Error | undefined;
  readonly #child: Bun.Subprocess<"ignore", "pipe", "pipe">;
  readonly #ready = Promise.withResolvers<number>();
  readonly #pending = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<void>>
  >();
  readonly #claims = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<void>>
  >();
  readonly #logged = new EventTarget();

  constructor(options: r<ReplicaOptions>, hooks: r<ReplicaHooks>) {
    this.slot = options.slot;
    this.ready = this.#ready.promise;
    this.#child = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        fileURLToPath(new URL("./api-harness.ts", import.meta.url)),
        "cluster",
        JSON.stringify({
          now: options.now,
          seed: options.seed,
          leaseMs: options.leaseMs,
          lockTtlMs: options.lockTtlMs,
        }),
      ],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        env: {
          ...AUTH_TEST_ENV,
          PORT: "0",
          PRIVATE_PORT: "0",
          MIN_APP_VERSION: "1.2.3",
          SHUTDOWN_GRACE_MS: "2000",
          CONTROL_DB_URL: options.url,
          TENANT_DB_FILE_ROOT: options.root,
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        ipc: (message: unknown) => this.#receive(message, hooks),
      },
    );
    const output = readLines(this.#child.stdout, (line) => this.#log(line));
    const stderr = new Response(this.#child.stderr).text();
    this.exited = Promise.all([this.#child.exited, output, stderr]).then(
      ([code, , text]) => ({ code, stderr: text }),
    );
    void this.exited.then(
      (exit) => this.#finish(exit),
      (error: unknown) => this.#finish({ code: -1, stderr: String(error) }),
    );
  }

  get alive(): boolean {
    return this.#alive;
  }

  get pid(): number {
    return this.#child.pid;
  }

  #receive(message: unknown, hooks: r<ReplicaHooks>) {
    const event = ClusterEvent.assert(message);
    if (event.event === "ready") this.#ready.resolve(event.port);
    else if (event.event === "done") {
      this.#pending.get(event.id)?.resolve();
      this.#pending.delete(event.id);
    } else if (event.event === "paused")
      hooks.paused(this, event.point, event.calls);
    else {
      hooks.mail(event.payload);
      this.#child.send({ kind: "mail_ack", id: event.id });
    }
  }

  #log(line: string) {
    this.lines.push(line);
    const record = LogLine.assert(JSON.parse(line));
    this.#logged.dispatchEvent(new Event(record.event));
    if (record.event === "cluster.tick") this.#marker = record.count;
    if (record.event !== "job.claim") return;
    if (record.state === "leased" && record.jobId !== undefined)
      this.claimed.add(record.jobId);
    if (record.state !== "empty" || this.#marker === undefined) return;
    this.#claims.get(this.#marker)?.resolve();
    this.#claims.delete(this.#marker);
    this.#marker = undefined;
  }

  #finish(exit: r<{ code: number; stderr: string }>) {
    this.#alive = false;
    const error = new Error(
      `Cluster replica ${this.slot} exited (${exit.code}): ${exit.stderr}`,
    );
    this.#failure = error;
    this.#ready.reject(error);
    for (const pending of [...this.#pending.values(), ...this.#claims.values()])
      pending.reject(error);
    this.#pending.clear();
    this.#claims.clear();
  }

  // Resolves when the replica applied the command and, for a tick, ran a claim pass after it.
  async command(command: r<Command>): Promise<void> {
    if (this.#failure !== undefined) throw this.#failure;
    const id = this.#sequence++;
    const done = Promise.withResolvers<void>();
    this.#pending.set(id, done);
    const claimed = Promise.withResolvers<void>();
    if (command.kind === "tick") this.#claims.set(id, claimed);
    else claimed.resolve();
    this.#child.send({ ...command, id });
    await Promise.all([done.promise, claimed.promise]);
  }

  // Resolves when the replica next logs `event`; scheduler sweeps run after the tick that starts them.
  logged(event: string): Promise<void> {
    const seen = Promise.withResolvers<void>();
    this.#logged.addEventListener(event, () => seen.resolve(), { once: true });
    return seen.promise;
  }

  kill() {
    this.#alive = false;
    this.#child.kill("SIGKILL");
  }

  async stop(): Promise<void> {
    if (this.#child.exitCode === null && this.#alive)
      this.#child.kill("SIGTERM");
    const exit = await this.exited;
    if (exit.code !== 0 || exit.stderr !== "")
      throw new Error(`Cluster replica ${this.slot} stop failed`);
  }
}
