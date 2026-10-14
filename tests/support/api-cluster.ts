import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import type { SendEmailPayload } from "@server/common/jobs/kinds";
import { fileURLToPath } from "node:url";
import {
  KILL_POINT_HEADER,
  REPLICA_HEADER,
  type KillPoint,
} from "./api-cluster-events";
import { ClusterReplica, type ReplicaOptions } from "./api-cluster-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { makeControlDb } from "./control-db-fixture";

// Both replicas sit behind one public origin, as behind the Fly proxy.
const PUBLIC_ORIGIN = new URL(AUTH_TEST_ENV.AUTH_BASE_URL).origin;
const DRAIN_STEPS = 50;

export type KillRecord = { slot: number; point: KillPoint; calls: number };
export type Sent =
  | { kind: "response"; response: Response; slot: number }
  | { kind: "lost"; slot: number };
type Body = r<Record<string, unknown>>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

class Mailbox {
  readonly mail: SendEmailPayload[] = [];
  readonly #changed = new EventTarget();

  add(payload: r<SendEmailPayload>) {
    this.mail.push({ ...payload });
    this.#changed.dispatchEvent(new Event("mail"));
  }

  count(to: string): number {
    return this.mail.filter((mail) => mail.to === to).length;
  }

  // Resolves once the mail captured from either replica's job runner satisfies `ready`.
  until(ready: r<() => boolean>): Promise<void> {
    if (ready()) return Promise.resolve();
    const result = Promise.withResolvers<void>();
    const check = () => {
      if (!ready()) return;
      this.#changed.removeEventListener("mail", check);
      result.resolve();
    };
    this.#changed.addEventListener("mail", check);
    return result.promise;
  }
}

export class ApiCluster {
  readonly mailbox = new Mailbox();
  readonly kills: KillRecord[] = [];
  readonly retired: ClusterReplica[] = [];
  readonly #replicas: ClusterReplica[] = [];
  readonly #options: r<Omit<ReplicaOptions, "slot" | "now">>;
  readonly #ports = new Map<ClusterReplica, number>();
  readonly #killed = new EventTarget();
  readonly #control: ControlDb;
  #now: number;
  #turn = 0;
  #spawned = 0;

  constructor(options: r<Omit<ReplicaOptions, "slot">>, control: ControlDb) {
    this.#options = options;
    this.#control = control;
    this.#now = options.now;
  }

  get now(): number {
    return this.#now;
  }

  get replicas(): readonly ClusterReplica[] {
    return this.#replicas;
  }

  async #spawn(slot: number) {
    const replica = new ClusterReplica(
      {
        ...this.#options,
        slot,
        now: this.#now,
        seed: this.#options.seed * 100 + this.#spawned++,
      },
      {
        mail: (payload) => this.mailbox.add(payload),
        paused: (paused, point, calls) => {
          if (!paused.alive) throw new Error("A killed replica paused again");
          this.kills.push({ slot: paused.slot, point, calls });
          paused.kill();
          this.#killed.dispatchEvent(new Event("kill"));
        },
      },
    );
    this.#replicas[slot] = replica;
    this.#ports.set(replica, await replica.ready);
  }

  async start() {
    await Promise.all([this.#spawn(0), this.#spawn(1)]);
  }

  // Resolves once the driver has killed `count` replicas at their seeded points.
  killed(count: number): Promise<void> {
    if (this.kills.length >= count) return Promise.resolve();
    const done = Promise.withResolvers<void>();
    const check = () => {
      if (this.kills.length < count) return;
      this.#killed.removeEventListener("kill", check);
      done.resolve();
    };
    this.#killed.addEventListener("kill", check);
    return done.promise;
  }

  // Replaces every killed replica with a fresh process on the shared clock.
  async restartDead() {
    for (const replica of [...this.#replicas]) {
      if (replica.alive) continue;
      const exit = await replica.exited;
      if (exit.stderr !== "" || exit.code === 0)
        throw new Error(`Killed replica exited unexpectedly (${exit.code})`);
      this.retired.push(replica);
      await this.#spawn(replica.slot);
    }
  }

  #pick(slot?: number): ClusterReplica {
    if (slot !== undefined) {
      const replica = this.#replicas[slot];
      if (replica?.alive !== true) throw new Error(`Replica ${slot} is down`);
      return replica;
    }
    for (let attempt = 0; attempt < this.#replicas.length; attempt++) {
      const replica = this.#replicas[this.#turn++ % this.#replicas.length]!;
      if (replica.alive) return replica;
    }
    throw new Error("No live API replica");
  }

  // The client alternates replicas on every request, unless it names one; a transport failure
  // counts as lost only when the driver killed that replica while the request was in flight.
  async send(path: string, init: r<RequestInit>, slot?: number): Promise<Sent> {
    const replica = this.#pick(slot);
    let response: Response;
    try {
      // Bun's fetch reads the init without writing it.
      response = await fetch(
        `http://127.0.0.1:${this.#ports.get(replica)}${path}`,
        init as RequestInit,
      );
    } catch (error) {
      if (replica.alive) throw error;
      return { kind: "lost", slot: replica.slot };
    }
    if (response.headers.get(REPLICA_HEADER) === String(replica.pid))
      return { kind: "response", response, slot: replica.slot };
    await response.body?.cancel();
    if (replica.alive) throw new Error("A response came from another process");
    return { kind: "lost", slot: replica.slot };
  }

  session() {
    const cookies = new Map<string, string>();
    return async (
      path: string,
      options: r<{
        body?: Body;
        method?: Method;
        killAt?: number;
        slot?: number;
      }> = {},
    ): Promise<Sent> => {
      const headers: Record<string, string> = {
        [APP_VERSION_HEADER]: "1.2.3",
        Origin: PUBLIC_ORIGIN,
        Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join(
          "; ",
        ),
      };
      if (options.body !== undefined)
        headers["Content-Type"] = "application/json";
      if (options.killAt !== undefined)
        headers[KILL_POINT_HEADER] = String(options.killAt);
      const sent = await this.send(
        path,
        {
          method:
            options.method ?? (options.body === undefined ? "GET" : "POST"),
          headers,
          redirect: "manual",
          // A pooled socket can outlive a killed replica whose port a restarted one reuses.
          keepalive: false,
          ...(options.body === undefined
            ? {}
            : { body: JSON.stringify(options.body) }),
        },
        options.slot,
      );
      if (sent.kind === "response")
        for (const header of sent.response.headers.getSetCookie()) {
          const pair = header.split(";", 1)[0]!;
          const separator = pair.indexOf("=");
          cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
        }
      return sent;
    };
  }

  async armMail(point: "mail_before" | "mail_after") {
    const replica = this.#pick();
    await replica.command({ kind: "arm_mail", point });
    return replica;
  }

  async tick(now: number) {
    if (now < this.#now) throw new RangeError("The cluster clock is monotonic");
    this.#now = now;
    await Promise.all(
      this.#replicas
        .filter((replica) => replica.alive)
        .map((replica) => replica.command({ kind: "tick", now })),
    );
  }

  #liveClaims(): ReadonlySet<string> {
    return new Set(
      this.#replicas
        .filter((replica) => replica.alive)
        .flatMap((replica) => [...replica.claimed]),
    );
  }

  // Advances the shared clock until no job is queued or leased. Leases held by killed
  // replicas expire and the live reaper requeues them; nothing waits on wall time.
  async drain() {
    let leased = new Set<string>();
    for (let step = 0; step < DRAIN_STEPS; step++) {
      const jobs = await this.#control.db
        .selectFrom("jobs")
        .select(["id", "state", "run_after", "lease_expires_at"])
        .where("state", "not in", ["succeeded", "failed_final", "cancelled"])
        .execute();
      if (jobs.length === 0) return step;
      const live = this.#liveClaims();
      // A lease seen on two passes without a live claimer belongs to a killed replica.
      const orphaned = jobs
        .filter(
          (job) =>
            job.state === "leased" && !live.has(job.id) && leased.has(job.id),
        )
        .map((job) => job.lease_expires_at ?? this.#now);
      leased = new Set(
        jobs.filter((job) => job.state === "leased").map((job) => job.id),
      );
      const due = jobs
        .filter((job) => job.state !== "leased")
        .map((job) => job.run_after);
      await this.tick(Math.max(this.#now + 1, ...orphaned, ...due));
    }
    throw new Error("Cluster jobs did not drain");
  }

  async stop() {
    const results = await Promise.allSettled(
      this.#replicas.map((replica) => replica.stop()),
    );
    for (const result of results)
      if (result.status === "rejected") throw result.reason;
  }

  // Cleanup after a failure: kill whatever still runs and wait for it to exit.
  async abort() {
    for (const replica of this.#replicas) if (replica.alive) replica.kill();
    await Promise.allSettled(this.#replicas.map((replica) => replica.exited));
  }
}

export async function startApiCluster(
  options: r<{ seed: number; now: number; leaseMs: number; lockTtlMs: number }>,
) {
  const fixture = await makeControlDb();
  try {
    await migrateControlDb(fixture.control.db);
    const cluster = new ApiCluster(
      {
        ...options,
        url: fixture.url,
        root: fileURLToPath(new URL("./tenants/", fixture.url)),
      },
      fixture.control,
    );
    try {
      await cluster.start();
    } catch (error) {
      await cluster.abort();
      throw error;
    }
    return { ...fixture, cluster };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}
