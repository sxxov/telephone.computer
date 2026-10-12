import { parseResponse } from "@common/contracts/parse-response";
import { type, type Type } from "arktype";
import type { ApiCluster, Sent } from "./api-cluster";
import { createSeededJobRandom } from "./job-fixture";

// Requests in flight per phase; the client alternates replicas on every request.
const PHASE_CONCURRENCY = 8;
// Bounds the sends of one operation: the first, and repeats after a lost or busy response.
const MAX_SENDS = 12;
// Extra mail requests that give the armed replica a mail job before the phase gives up.
const MAX_NUDGES = 20;
// Kill points 0..5: 0 pauses before the handler, 1..4 at that control-DB call, beyond them after it.
const KILL_POINTS = 6;

export type Outcome<T> =
  { kind: "happened"; value: T } | { kind: "not_happened" };
export type WriteOperation<T> = {
  name: string;
  send: (killAt: number | undefined) => Promise<Sent>;
  accept: (response: Response) => Promise<T>;
  probe: () => Promise<Outcome<T>>;
  // Better Auth writes are not retried on a busy local control DB and answer 500 (reported
  // with P1-11). Such an outcome is then read through the probe, or the operation is known
  // to commit nothing before failing and is repeated.
  busy?: "probe" | "repeat";
};
// A number pins the request kill point instead of drawing it from the seed.
export type PhaseKill = "request" | "mail" | number | undefined;
type Counters = {
  acknowledged: number;
  lost: number;
  busy: number;
  happened: number;
  repeated: number;
};
type PhaseOptions = {
  nudge?: (kills: number) => Promise<void>;
  concurrency?: number;
};
type MailPoint = "mail_before" | "mail_after";

export class LoadDriver {
  readonly cluster: r<ApiCluster>;
  readonly #counters = new Map<string, Counters>();
  readonly #random: () => number;
  // Mail jobs that happened: acknowledged sends, lost sends found to have happened, and probes.
  #expectedMailJobs = 0;
  // Extra mail requests whose responses were lost; each may or may not have queued a job.
  #uncertainMailJobs = 0;

  constructor(cluster: r<ApiCluster>, seed: number) {
    this.cluster = cluster;
    this.#random = createSeededJobRandom(seed);
  }

  get counters(): ReadonlyMap<string, r<Counters>> {
    return this.#counters;
  }

  get expectedMailJobs(): number {
    return this.#expectedMailJobs;
  }

  get uncertainMailJobs(): number {
    return this.#uncertainMailJobs;
  }

  expectMailJobs(count: number) {
    this.#expectedMailJobs += count;
  }

  allowUncertainMailJob() {
    this.#uncertainMailJobs += 1;
  }

  noteBusy(name: string) {
    this.#count(name).busy += 1;
  }

  #count(name: string): Counters {
    const existing = this.#counters.get(name);
    if (existing !== undefined) return existing;
    const counters = {
      acknowledged: 0,
      lost: 0,
      busy: 0,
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
    if (sent.kind === "lost") counters.lost += 1;
    else if (operation.busy === undefined || sent.response.status !== 500) {
      const value = await operation.accept(sent.response);
      counters.acknowledged += 1;
      return { kind: "happened", value };
    } else {
      counters.busy += 1;
      await sent.response.arrayBuffer();
      if (operation.busy === "repeat") return { kind: "not_happened" };
    }
    const outcome = await operation.probe();
    if (outcome.kind === "happened") counters.happened += 1;
    return outcome;
  }

  #plan(kill: PhaseKill, length: number) {
    const request = kill === "request" || typeof kill === "number";
    const target = request ? Math.floor(this.#random() * length) : -1;
    const drawn = Math.floor(this.#random() * KILL_POINTS);
    const mail: MailPoint = this.#random() < 0.5 ? "mail_before" : "mail_after";
    return { target, killAt: typeof kill === "number" ? kill : drawn, mail };
  }

  // The armed replica dies inside its next mail job; more mail is requested until it has one.
  async #awaitMailKill(
    kills: number,
    nudge: r<PhaseOptions["nudge"]> | undefined,
  ) {
    for (let attempt = 0; this.cluster.kills.length === kills; attempt++) {
      if (nudge === undefined || attempt === MAX_NUDGES)
        throw new Error("The replica armed to die in a mail job sent none");
      await nudge(kills);
    }
  }

  // Runs one phase with bounded concurrency. A seeded operation carries the kill point, or a
  // replica is armed to die inside its next mail job; killed replicas restart afterwards.
  async phase<T>(
    items: readonly T[],
    kill: PhaseKill,
    run: r<(item: T, killAt: number | undefined) => Promise<void>>,
    options: r<PhaseOptions> = {},
  ) {
    if (items.length === 0) throw new Error("A phase needs operations");
    const plan = this.#plan(kill, items.length);
    const kills = this.cluster.kills.length;
    if (kill === "mail") await this.cluster.armMail(plan.mail);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const index = next++;
        const killAt = index === plan.target ? plan.killAt : undefined;
        await run(items[index]!, killAt);
      }
    };
    await Promise.all(
      Array.from({ length: options.concurrency ?? PHASE_CONCURRENCY }, worker),
    );
    if (kill === "mail") await this.#awaitMailKill(kills, options.nudge);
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
