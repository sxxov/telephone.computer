import {
  PushRegistrationChanged,
  PushRegistrationCreated,
} from "@common/contracts/http/push";
import { parseResponse } from "@common/contracts/parse-response";
import { createPushCapabilityMinter } from "@server/api/auth/push-capability";
import { systemClock } from "@server/common/platform/clock";
import { retry } from "@server/common/platform/retry";
import { type } from "arktype";
import { flyMachines } from "./commands";
import { flyOrigin } from "./names";
import { readSecretFile, secretPath } from "./secrets";
import type { Deps } from "./steps";

// The checks that follow a deploy. Each retries within a deadline, because a new machine's certificate and routes take
// a moment, and ends in an error that says what is wrong rather than a status code.

const ATTEMPTS = 8;
const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 15_000;
const DEADLINE_MS = 180_000;
const REQUEST_TIMEOUT_MS = 10_000;
const CAPABILITY_TTL_MS = 300_000;

const retried = <T>(d: r<Deps>, fn: () => Promise<T>) =>
  retry(fn, {
    attempts: ATTEMPTS,
    baseMs: RETRY_BASE_MS,
    maxMs: RETRY_MAX_MS,
    isRetryable: () => true,
    signal: AbortSignal.timeout(DEADLINE_MS),
    ...(d.sleep === undefined ? {} : { sleep: d.sleep }),
  });

const Machines = type({
  // An id becomes an argument of `fly machine destroy`, so only plain ids are accepted from the listing.
  id: /^[a-z0-9]+$/,
  state: "string",
  region: "string",
  "checks?": type({ status: "string" }).array(),
}).array();
type Machine = (typeof Machines.infer)[number];

/**
 * The app's machines from `fly machine list --json`, or undefined in a dry run. An unexpected shape is an error,
 * never "no machines".
 */
export async function listMachines(
  d: r<Deps>,
  app: string,
): Promise<readonly Machine[] | undefined> {
  const output = await d.x.run(flyMachines(app));
  if (output === undefined) return undefined;
  const machines = Machines(JSON.parse(output) as unknown);
  if (machines instanceof type.errors)
    throw new Error("unexpected `fly machine list --json` output");
  return machines;
}

/** What is wrong with one machine: not started, or a check not passing; and, when `region` is given, outside it. */
function machineProblems(machine: r<Machine>, region?: string): string[] {
  return [
    ...(machine.state === "started"
      ? []
      : [`${machine.id} is ${machine.state}`]),
    ...(region === undefined || machine.region === region
      ? []
      : [`${machine.id} is in ${machine.region}`]),
    ...(machine.checks ?? [])
      .filter((check) => check.status !== "passing")
      .map((check) => `${machine.id} has a check ${check.status}`),
  ];
}

/** `fly machine list --json` must show `count` machines, all started in the environment's region with every check passing. */
export async function checkMachines(d: r<Deps>, app: string, count: number) {
  await retried(d, async () => {
    const machines = await listMachines(d, app);
    if (machines === undefined) return;
    const problems = machines.flatMap((machine) =>
      machineProblems(machine, d.settings.env.region),
    );
    if (machines.length !== count)
      problems.push(`${machines.length} machines, expected ${count}`);
    if (problems.length > 0) throw new Error(problems.join("; "));
  });
}

/**
 * At least `count` machines are in the environment's region and every one of them is started with its checks passing.
 * Machines elsewhere are ignored: this is the wait that comes before they are destroyed.
 */
export async function checkMachinesInRegion(
  d: r<Deps>,
  app: string,
  count: number,
) {
  const { region } = d.settings.env;
  await retried(d, async () => {
    const machines = await listMachines(d, app);
    if (machines === undefined) return;
    const here = machines.filter((machine) => machine.region === region);
    const problems = here.flatMap((machine) => machineProblems(machine));
    if (here.length < count)
      problems.push(`${here.length} machines in ${region}, expected ${count}`);
    if (problems.length > 0) throw new Error(problems.join("; "));
  });
}

/**
 * `GET /health` on the app's fly.dev origin, from this Mac (outside Fly) over HTTPS. The fly.dev name works before an
 * owner's own domain has its DNS records and certificate.
 */
export async function checkHealth(d: r<Deps>, app: string) {
  const url = `${flyOrigin(app)}/health`;
  await d.x.act("check", `GET ${url} (expects {"kind":"healthy"})`, () =>
    retried(d, async () => {
      const response = await d.http(url, {
        method: "GET",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const body: unknown = response.ok ? await response.json() : undefined;
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      if (!isHealthy(body)) throw new Error(`${url} is not healthy`);
    }),
  );
}

function isHealthy(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "kind" in body &&
    body.kind === "healthy"
  );
}

type Registration = { id: string; manageToken: string };

/**
 * A registration round trip from outside Fly: a push capability signed with the API's key for the environment (the
 * relay holds the public half) creates an FCM registration on the relay's fly.dev origin, whose endpoint must be on the
 * relay's public origin, and the registration's manage token then revokes it. It reaches the relay's database and its
 * FCM platform setting, not FCM.
 */
export async function registrationRoundTrip(d: r<Deps>) {
  const origin = flyOrigin(d.settings.env.apps.relay);
  const publicOrigin = d.settings.env.origins.relay;
  const kind = d.settings.env.kind;
  const api = secretPath(d.settings.secretsDir, "api");
  let created: Registration | undefined;
  await d.x.act(
    "check",
    `POST ${origin}/v2/registrations (an fcm registration under a capability signed with the API's ${kind} key)`,
    async () => {
      const key = readSecretFile(api).PUSH_CAPABILITY_SIGNING_KEY ?? "";
      if (key === "")
        throw new Error(
          "PUSH_CAPABILITY_SIGNING_KEY is not in api.env: run the secrets/generate step",
        );
      const mint = createPushCapabilityMinter(
        key,
        systemClock,
        CAPABILITY_TTL_MS,
      );
      const { capability } = mint(`${kind}-check-user`, `${kind}-check-device`);
      const response = await d.http(`${origin}/v2/registrations`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${capability}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          network: "whatsapp",
          destination: { platform: "fcm", token: `${kind}-check-token` },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const result = parseResponse(
        PushRegistrationCreated,
        await response.json(),
      );
      if (!("kind" in result) || result.kind !== "registered")
        throw new Error(`registration answered ${answerOf(result)}`);
      if (!result.endpoint.startsWith(`${publicOrigin}/push/`))
        throw new Error(
          "the registration endpoint is not on the relay's public origin",
        );
      created = { id: result.registrationId, manageToken: result.manageToken };
    },
  );
  await d.x.act(
    "check",
    `DELETE ${origin}/v2/registrations/<id> (revokes it with its manage token)`,
    async () => {
      if (created === undefined) throw new Error("no registration to revoke");
      const response = await d.http(
        `${origin}/v2/registrations/${created.id}`,
        {
          method: "DELETE",
          headers: { authorization: `Bearer ${created.manageToken}` },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      const result = parseResponse(
        PushRegistrationChanged,
        await response.json(),
      );
      if (!("kind" in result) || result.kind !== "revoked")
        throw new Error(`revocation answered ${answerOf(result)}`);
    },
  );
}

/** What a response said, for an error message: its kind, or that it did not match the contract. */
function answerOf(result: unknown): string {
  return typeof result === "object" && result !== null && "kind" in result
    ? String(result.kind)
    : "something outside the contract";
}
