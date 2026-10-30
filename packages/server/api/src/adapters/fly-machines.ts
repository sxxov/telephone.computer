import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { retry } from "@server/common/platform/retry";
import { type } from "arktype";

export const FLY_MACHINES_API_URL = "https://api.machines.dev/v1/";

export type Machine = {
  id: string;
  name: string;
  state: string;
  /** The machine version; every update (platform recreate) changes it. */
  instanceId: string | null;
};
export type MachineWaitState = "started" | "stopped";
type Guest = {
  cpu_kind: "shared" | "performance";
  cpus: number;
  memory_mb: number;
};

/**
 * A worker machine's full Machines API config (C103): a pinned image, no restart,
 * an ephemeral root filesystem and no volumes, so every update reboots it clean.
 * The http service lets the Fly proxy route `fly-replay` to the machine but never
 * boots (autostart) or suspends (autostop) one.
 */
export type WorkerMachineConfig = {
  image: string;
  env: Readonly<Record<string, string>>;
  restart: { policy: "no" };
  auto_destroy: false;
  guest: Guest & { persist_rootfs: "never" };
  mounts: readonly [];
  services: readonly [
    {
      protocol: "tcp";
      internal_port: number;
      autostart: false;
      autostop: "off";
      ports: readonly [
        { port: 80; handlers: readonly ["http"] },
        { port: 443; handlers: readonly ["tls", "http"] },
      ];
    },
  ];
};

/** Machines API operations; only the API's machine manager calls them. */
export interface FlyMachines {
  /** Creates the machine without booting it; an update later boots it for a job. */
  create(
    name: string,
    config: r<WorkerMachineConfig>,
    signal: AbortSignal,
  ): Promise<Machine>;
  /** The platform recreate: a full config replacement, then a start that boots the fresh instance. */
  update(
    id: string,
    config: r<WorkerMachineConfig>,
    signal: AbortSignal,
  ): Promise<Machine>;
  get(id: string, signal: AbortSignal): Promise<Machine | null>;
  waitFor(
    id: string,
    state: MachineWaitState,
    signal: AbortSignal,
    instanceId?: string,
  ): Promise<void>;
  /** Destroys the machine; a machine that is already gone counts as destroyed. */
  destroy(id: string, signal: AbortSignal): Promise<void>;
  list(signal: AbortSignal): Promise<readonly Machine[]>;
}

export function workerMachineConfig(
  input: r<{
    image: string;
    guest: Guest;
    port: number;
    env: Record<string, string>;
  }>,
): WorkerMachineConfig {
  return {
    image: input.image,
    env: input.env,
    restart: { policy: "no" },
    auto_destroy: false,
    guest: { ...input.guest, persist_rootfs: "never" },
    mounts: [],
    services: [
      {
        protocol: "tcp",
        internal_port: input.port,
        autostart: false,
        autostop: "off",
        ports: [
          { port: 80, handlers: ["http"] },
          { port: 443, handlers: ["tls", "http"] },
        ],
      },
    ],
  };
}

type Configuration = { app: string; token: string };
type Policy = {
  requestTimeoutMs: number;
  leaseTtlSeconds: number;
  waitSeconds: number;
  retryAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
};
type MachinesRequest = (request: Request) => Promise<Response>;
type Send = {
  method: "GET" | "POST" | "DELETE";
  path?: string;
  query?: Readonly<Record<string, string>>;
  body?: unknown;
  nonce?: string;
  timeoutMs?: number;
};

const MachineBody = type({
  id: "string > 0",
  "name?": "string",
  state: "string",
  "instance_id?": "string",
});
const LeaseBody = type({ data: { nonce: "string > 0" } });
const RETRYABLE = new Set([
  "fly_machines_unavailable",
  "fly_machines_rate_limited",
]);

function failure(status: number): AppError {
  if (status === 401 || status === 403)
    return new AppError("fly_machines_unauthorized", {});
  if (status === 404) return new AppError("fly_machine_not_found", {});
  if (status === 409 || status === 412)
    return new AppError("fly_machine_conflict", {});
  if (status === 429) return new AppError("fly_machines_rate_limited", {});
  if (status >= 500) return new AppError("fly_machines_unavailable", {});
  return new AppError("fly_machines_rejected", {});
}

function machine(body: unknown): Machine {
  const parsed = MachineBody(body);
  if (parsed instanceof type.errors)
    throw new AppError("fly_machines_invalid_response", {});
  return {
    id: parsed.id,
    name: parsed.name ?? "",
    state: parsed.state,
    instanceId: parsed.instance_id ?? null,
  };
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel();
}

class FlyMachinesClient implements FlyMachines {
  readonly #machines: string;
  readonly #token: string;
  readonly #request: r<MachinesRequest>;
  readonly #clock: Clock;
  readonly #policy: r<Policy>;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(
    base: URL,
    config: r<Configuration>,
    request: r<MachinesRequest>,
    clock: Clock,
    policy: r<Policy>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    for (const value of Object.values(policy)) {
      if (!Number.isSafeInteger(value) || value < 1)
        throw new RangeError("Machines API limits must be positive integers");
    }
    this.#machines = new URL(
      `apps/${encodeURIComponent(config.app)}/machines`,
      base,
    ).href;
    this.#token = config.token;
    this.#request = request;
    this.#clock = clock;
    this.#policy = policy;
    this.#logger = logger;
  }

  async #send(
    kind: string,
    signal: AbortSignal,
    send: r<Send>,
  ): Promise<Response> {
    const url = new URL(
      send.path === undefined
        ? this.#machines
        : `${this.#machines}/${send.path}`,
    );
    for (const [key, value] of Object.entries(send.query ?? {}))
      url.searchParams.set(key, value);
    const started = this.#clock.now();
    const response = await this.#request(
      new Request(url, {
        method: send.method,
        headers: {
          Authorization: `Bearer ${this.#token}`,
          ...(send.body === undefined
            ? {}
            : { "Content-Type": "application/json" }),
          ...(send.nonce === undefined
            ? {}
            : { "fly-machine-lease-nonce": send.nonce }),
        },
        ...(send.body === undefined ? {} : { body: JSON.stringify(send.body) }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(send.timeoutMs ?? this.#policy.requestTimeoutMs),
        ]),
      }),
    );
    this.#logger.info("fly.machines", {
      kind,
      status: response.status,
      durationMs: this.#clock.now() - started,
    });
    return response;
  }

  async #json(response: Response): Promise<unknown> {
    if (response.status < 200 || response.status > 299) {
      await discard(response);
      throw failure(response.status);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new AppError("fly_machines_invalid_response", { cause: error });
    }
  }

  async #operation<T>(
    kind: string,
    signal: AbortSignal,
    idempotent: boolean,
    work: r<() => Promise<T>>,
  ): Promise<T> {
    try {
      return await retry(work, {
        attempts: idempotent ? this.#policy.retryAttempts : 1,
        baseMs: this.#policy.retryBaseMs,
        maxMs: this.#policy.retryMaxMs,
        // Idempotent calls retry provider overload and transport failures, never a refusal.
        isRetryable: (error) =>
          error instanceof AppError ? RETRYABLE.has(error.code) : true,
        signal,
      });
    } catch (error) {
      this.#logger.error("fly.machines_failed", {
        kind,
        ...errorFields(error),
      });
      if (error instanceof AppError) throw error;
      throw new AppError("fly_machines_failed", { cause: error });
    }
  }

  create(name: string, config: r<WorkerMachineConfig>, signal: AbortSignal) {
    return this.#operation("create", signal, false, async () =>
      machine(
        await this.#json(
          await this.#send("create", signal, {
            method: "POST",
            body: { name, config, skip_launch: true },
          }),
        ),
      ),
    );
  }

  update(id: string, config: r<WorkerMachineConfig>, signal: AbortSignal) {
    return this.#operation("update", signal, false, async () => {
      const lease = LeaseBody(
        await this.#json(
          await this.#send("lease", signal, {
            method: "POST",
            path: `${encodeURIComponent(id)}/lease`,
            body: {
              ttl: this.#policy.leaseTtlSeconds,
              description: "machine manager recreate",
            },
          }),
        ),
      );
      if (lease instanceof type.errors)
        throw new AppError("fly_machines_invalid_response", {});
      try {
        // Fly leaves a machine that was not started stopped after an update, whatever skip_launch says
        // ("leaving the new version stopped"), and every pooled machine is stopped: the update only
        // replaces the config, and the start boots the new version under the same lease.
        const updated = machine(
          await this.#json(
            await this.#send("update", signal, {
              method: "POST",
              path: encodeURIComponent(id),
              body: { config, skip_launch: true },
              nonce: lease.data.nonce,
            }),
          ),
        );
        await this.#json(
          await this.#send("start", signal, {
            method: "POST",
            path: `${encodeURIComponent(id)}/start`,
            nonce: lease.data.nonce,
          }),
        );
        return updated;
      } finally {
        await this.#release(id, lease.data.nonce, signal);
      }
    });
  }

  async #release(id: string, nonce: string, signal: AbortSignal) {
    try {
      const response = await this.#send("lease_release", signal, {
        method: "DELETE",
        path: `${encodeURIComponent(id)}/lease`,
        nonce,
      });
      await discard(response);
      if (response.status !== 200 && response.status !== 404)
        throw failure(response.status);
    } catch (error) {
      // An unreleased lease expires after its TTL; the update result stands.
      this.#logger.error("fly.machines_failed", {
        kind: "lease_release",
        ...errorFields(error),
      });
    }
  }

  get(id: string, signal: AbortSignal) {
    return this.#operation("get", signal, true, async () => {
      const response = await this.#send("get", signal, {
        method: "GET",
        path: encodeURIComponent(id),
      });
      if (response.status === 404) {
        await discard(response);
        return null;
      }
      return machine(await this.#json(response));
    });
  }

  waitFor(
    id: string,
    state: MachineWaitState,
    signal: AbortSignal,
    instanceId?: string,
  ) {
    return this.#operation("wait", signal, true, async () => {
      // The wait endpoint blocks server-side for up to waitSeconds per request.
      for (;;) {
        signal.throwIfAborted();
        const response = await this.#send("wait", signal, {
          method: "GET",
          path: `${encodeURIComponent(id)}/wait`,
          query: {
            state,
            timeout: String(this.#policy.waitSeconds),
            ...(instanceId === undefined ? {} : { instance_id: instanceId }),
          },
          timeoutMs:
            this.#policy.requestTimeoutMs + this.#policy.waitSeconds * 1000,
        });
        if (response.status !== 408) {
          await this.#json(response);
          return;
        }
        await discard(response);
      }
    });
  }

  destroy(id: string, signal: AbortSignal) {
    return this.#operation("destroy", signal, true, async () => {
      const response = await this.#send("destroy", signal, {
        method: "DELETE",
        path: encodeURIComponent(id),
        query: { force: "true" },
      });
      if (response.status === 404) {
        await discard(response);
        return;
      }
      await this.#json(response);
    });
  }

  list(signal: AbortSignal) {
    return this.#operation("list", signal, true, async () => {
      const body = await this.#json(
        await this.#send("list", signal, { method: "GET" }),
      );
      if (!Array.isArray(body))
        throw new AppError("fly_machines_invalid_response", {});
      return body.map(machine);
    });
  }
}

export function createFlyMachines(
  base: URL,
  config: r<Configuration>,
  request: r<MachinesRequest>,
  clock: Clock,
  policy: r<Policy>,
  logger: r<ReturnType<typeof createLogger>>,
): FlyMachines {
  return new FlyMachinesClient(base, config, request, clock, policy, logger);
}
