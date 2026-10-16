import type { ControlDb } from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import type { TenantDbProvider } from "@server/common/tenant-db/provider";
import type { Kysely, KyselyPlugin } from "kysely";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  KILL_POINT_HEADER,
  REPLICA_HEADER,
  type KillPoint,
} from "./api-cluster-events";

type RequestPoint = { at: number; calls: number; done: boolean };
type ProvisionPoint = "provision_before" | "provision_after";

// Seeded kill points pause one tagged request, or the next tenant provisioning, until the driver sends SIGKILL.
class ReplicaFaults {
  readonly #requests = new AsyncLocalStorage<RequestPoint>();
  readonly #onPause: r<(point: KillPoint, calls: number) => void>;
  readonly #halted = Promise.withResolvers<never>();
  #provision: ProvisionPoint | undefined;
  #paused = false;

  constructor(onPause: r<(point: KillPoint, calls: number) => void>) {
    this.#onPause = onPause;
  }

  // The first pause asks the driver for SIGKILL; a job chain that inherited the request's
  // context may reach a second point before it arrives, and only waits.
  #pause(point: KillPoint, calls: number): Promise<never> {
    if (!this.#paused) this.#onPause(point, calls);
    this.#paused = true;
    return this.#halted.promise;
  }

  async #gate(): Promise<void> {
    const point = this.#requests.getStore();
    if (point === undefined || point.done) return;
    point.calls += 1;
    if (point.calls === point.at) await this.#pause("statement", point.calls);
  }

  readonly fetch = async (
    request: Request,
    handle: r<(request: Request) => Response | Promise<Response>>,
  ): Promise<Response> => {
    const response = await this.#handle(request, handle);
    // The driver tells this replica's answers from another process that reused a freed port.
    const headers = new Headers(response.headers);
    headers.set(REPLICA_HEADER, String(process.pid));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  async #handle(
    request: Request,
    handle: r<(request: Request) => Response | Promise<Response>>,
  ): Promise<Response> {
    const header = request.headers.get(KILL_POINT_HEADER);
    if (header === null) return handle(request);
    const point = { at: Number(header), calls: 0, done: false };
    if (point.at === 0) await this.#pause("received", 0);
    const response = await this.#requests.run(point, () => handle(request));
    point.done = true;
    // The handler finished every write; only the response is lost.
    await response.arrayBuffer();
    return this.#pause("handled", point.calls);
  }

  armProvision(point: ProvisionPoint) {
    this.#provision = point;
  }

  // A provision_tenant job reaches its tenant database through the provider: the armed replica dies there,
  // holding the job's lease, just before the database is resolved or just after.
  provider(inner: r<TenantDbProvider>): TenantDbProvider {
    return {
      resolve: async (tenantId, access) => {
        const point = this.#provision;
        this.#provision = undefined;
        if (point === "provision_before") await this.#pause(point, 0);
        const connection = await inner.resolve(tenantId, access);
        if (point === "provision_after") await this.#pause(point, 0);
        return connection;
      },
    };
  }

  control(inner: ControlDb): ControlDb {
    const gate = () => this.#gate();
    const plugin: KyselyPlugin = {
      transformQuery: (args) => args.node,
      transformResult: async (args) => {
        await gate();
        return args.result;
      },
    };
    let source: Kysely<ControlSchema> | undefined;
    let observed: Kysely<ControlSchema> | undefined;
    return {
      get db() {
        // One wrapper per Kysely handle; recovery keeps the handle and replaces its connection.
        if (observed === undefined || source !== inner.db) {
          source = inner.db;
          observed = inner.db.withPlugin(plugin);
        }
        return observed;
      },
      run: async (query) => {
        await gate();
        return inner.run(query);
      },
      batch: async (queries) => {
        await gate();
        return inner.batch(queries);
      },
      withWriteRetry: (fn, signal, options) =>
        inner.withWriteRetry(fn, signal, options),
      close: () => inner.close(),
    };
  }
}

export function createReplicaFaults(
  onPause: r<(point: KillPoint, calls: number) => void>,
) {
  return new ReplicaFaults(onPause);
}
