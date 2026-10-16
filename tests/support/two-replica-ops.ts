import { parseResponse } from "@common/contracts/parse-response";
import { type, type Type } from "arktype";
import type { ApiCluster, Sent } from "./api-cluster";
import { createSeededJobRandom } from "./job-fixture";

// Requests in flight per phase; the client alternates replicas on every request.
const PHASE_CONCURRENCY = 8;
// Bounds the sends of one operation: the first, and repeats after a lost response.
const MAX_SENDS = 12;
// Kill points 0..5: 0 pauses before the handler, 1..4 at that control-DB call, beyond them after it.
const KILL_POINTS = 6;

export type Outcome<T> =
  { kind: "happened"; value: T } | { kind: "not_happened" };
export type WriteOperation<T> = {
  name: string;
  send: (killAt: number | undefined) => Promise<Sent>;
  accept: (response: Response) => Promise<T>;
  probe: () => Promise<Outcome<T>>;
};
// A number pins the request kill point instead of drawing it from the seed. "provision" arms a replica to die
// inside the next tenant provisioning it runs, before or after its database is resolved (drawn from the seed,
// or pinned by naming the point), and sends the phase's requests to it while it is up.
export type ProvisionKill = "provision_before" | "provision_after";
export type PhaseKill =
  "request" | "provision" | ProvisionKill | number | undefined;
type Counters = {
  acknowledged: number;
  lost: number;
  happened: number;
  repeated: number;
};

export class LoadDriver {
  readonly cluster: r<ApiCluster>;
  readonly #counters = new Map<string, Counters>();
  readonly #random: () => number;

  constructor(cluster: r<ApiCluster>, seed: number) {
    this.cluster = cluster;
    this.#random = createSeededJobRandom(seed);
  }

  get counters(): ReadonlyMap<string, r<Counters>> {
    return this.#counters;
  }

  #count(name: string): Counters {
    const existing = this.#counters.get(name);
    if (existing !== undefined) return existing;
    const counters = {
      acknowledged: 0,
      lost: 0,
      happened: 0,
      repeated: 0,
    };
    this.#counters.set(name, counters);
    return counters;
  }

  // A response that never arrived is resolved by reading state through the live replica;
  // only an operation that did not happen is sent again.
  async write<T>(operation: r<WriteOperation<T>>, killAt?: number): Promise<T> {
    const counters = this.#count(operation.name);
    let sent = await operation.send(killAt);
    for (let sends = 1; sends < MAX_SENDS; sends++) {
      const outcome = await this.#resolve(operation, sent, counters);
      if (outcome.kind === "happened") return outcome.value;
      counters.repeated += 1;
      sent = await operation.send(undefined);
    }
    throw new Error(`${operation.name} did not complete in ${MAX_SENDS} sends`);
  }

  async #resolve<T>(
    operation: r<WriteOperation<T>>,
    sent: r<Sent>,
    counters: wr<Counters>,
  ): Promise<Outcome<T>> {
    if (sent.kind === "response") {
      const value = await operation.accept(sent.response);
      counters.acknowledged += 1;
      return { kind: "happened", value };
    }
    counters.lost += 1;
    const outcome = await operation.probe();
    if (outcome.kind === "happened") counters.happened += 1;
    return outcome;
  }

  #plan(kill: PhaseKill, length: number) {
    const request = kill === "request" || typeof kill === "number";
    const target = request ? Math.floor(this.#random() * length) : -1;
    const drawn = Math.floor(this.#random() * KILL_POINTS);
    const job: ProvisionKill =
      kill === "provision_before" || kill === "provision_after"
        ? kill
        : this.#random() < 0.5
          ? "provision_before"
          : "provision_after";
    return { target, killAt: typeof kill === "number" ? kill : drawn, job };
  }

  // Runs one phase with bounded concurrency. One seeded operation carries the kill point, or a
  // replica is armed to die inside its next provisioning job (`slot` names it, so its requests queue
  // that work); the replica that dies is restarted afterwards and its leased jobs expire and run again.
  async phase<T>(
    items: readonly T[],
    kill: PhaseKill,
    run: r<
      (
        item: T,
        killAt: number | undefined,
        slot: number | undefined,
      ) => Promise<void>
    >,
  ) {
    if (items.length === 0) throw new Error("A phase needs operations");
    const plan = this.#plan(kill, items.length);
    const kills = this.cluster.kills.length;
    const armed =
      typeof kill === "string" && kill.startsWith("provision")
        ? await this.cluster.armProvision(plan.job)
        : undefined;
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const index = next++;
        const killAt = index === plan.target ? plan.killAt : undefined;
        await run(items[index]!, killAt, armed?.slot);
      }
    };
    await Promise.all(Array.from({ length: PHASE_CONCURRENCY }, worker));
    if (kill !== undefined) await this.cluster.killed(kills + 1);
    if (this.cluster.kills.length !== kills + (kill === undefined ? 0 : 1))
      throw new Error("A phase killed an unexpected number of replicas");
    await this.cluster.restartDead();
    await this.cluster.drain();
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.#random() * items.length)]!;
  }

  between(minimum: number, maximum: number): number {
    return minimum + Math.floor(this.#random() * (maximum - minimum + 1));
  }

  shuffle<T>(items: readonly T[]): T[] {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index--) {
      const other = Math.floor(this.#random() * (index + 1));
      [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
    }
    return shuffled;
  }
}

// For operations in phases without a planned kill, a lost response is itself a failure.
export function unexpectedLoss<T>(name: string): () => Promise<Outcome<T>> {
  return () => Promise.reject(new Error(`${name} lost without a planned kill`));
}

export async function expectStatus(
  response: Response,
  status: number,
  name: string,
): Promise<string> {
  const text = await response.text();
  if (response.status !== status)
    throw new Error(`${name} returned ${response.status}: ${text}`);
  return text;
}

export async function readJson(
  response: Response,
  status: number,
  name: string,
): Promise<unknown> {
  return JSON.parse(await expectStatus(response, status, name));
}

// Responses go through parseResponse, so additive server fields never fail the client.
export async function readContract<S extends Type>(
  response: Response,
  status: number | undefined,
  name: string,
  schema: S,
) {
  const text = await response.text();
  if (status !== undefined && response.status !== status)
    throw new Error(`${name} returned ${response.status}: ${text}`);
  const result = parseResponse(schema, JSON.parse(text));
  if (result instanceof type.errors)
    throw new Error(`Invalid ${name} response`);
  return result;
}

export function delivered(sent: r<Sent>, name: string): Response {
  if (sent.kind === "lost")
    throw new Error(`${name} was lost reading through the live replica`);
  return sent.response;
}
