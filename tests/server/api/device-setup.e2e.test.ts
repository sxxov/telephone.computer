import {
  PutSetupSummaryResult,
  type PutSetupSummary,
} from "@common/contracts/http/device-setup";
import { InvalidDeviceRequest } from "@common/contracts/http/devices";
import { SETUP_SUMMARY_MIN_INTERVAL_MS } from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnUploadLocksApi } from "../../support/upload-locks-process";

// PUT /v2/devices/self/setup (FT-08, C131) through the real API process: strict input, the calling device as
// the only target, the write-rate bound on the API's clock, and logs that name no more than ids and codes.

let api: Awaited<ReturnType<typeof spawnUploadLocksApi>>;
type Caller = Awaited<ReturnType<typeof api.session>>;

beforeAll(async () => {
  api = await spawnUploadLocksApi();
});

afterAll(async () => {
  await api.cleanup();
});

const fact = (
  id: PutSetupSummary["facts"][number]["fact"],
  state: PutSetupSummary["facts"][number]["state"],
  code: string | null = null,
  stuck = false,
) => ({
  fact: id,
  state,
  code,
  since: "2026-10-17T08:00:00Z",
  budgetMs: 600_000,
  stuck,
  counts: [{ name: "conversations", value: 312 }],
});
const summary = {
  network: "whatsapp",
  facts: [
    fact("signed_in", "done"),
    fact("history_received", "working", "receiving", true),
    fact("device_registered", "failing", "relay_unreachable"),
  ],
};

async function deviceSession(userIndex: number, installationId: string) {
  const request = await api.session(userIndex);
  const response = await request("/v2/devices", { installationId });
  expect(response.status).toBe(201);
  const device = (await response.json()) as { deviceId: string };
  return { request, deviceId: device.deviceId };
}

async function put(request: Caller, body: r<Record<string, unknown>>) {
  const response = await request("/v2/devices/self/setup", body, "PUT");
  const result = parseResponse(
    PutSetupSummaryResult,
    await response.clone().json(),
  );
  return { response, result };
}

function storedOf(deviceId: string) {
  return api.control.db
    .selectFrom("devices")
    .select("setup_summary")
    .where("id", "=", deviceId)
    .executeTakeFirstOrThrow();
}

test("the calling device stores its summary, and only its own row changes", async () => {
  const mine = await deviceSession(0, "setup-installation-mine");
  const other = await deviceSession(1, "setup-installation-other");
  const { response, result } = await put(mine.request, summary);
  expect(response.status).toBe(200);
  expect(result).toEqual({ kind: "stored" });
  const row = await storedOf(mine.deviceId);
  expect(JSON.parse(row.setup_summary!)).toEqual({
    whatsapp: { reportedAt: expect.any(Number), facts: summary.facts },
  });
  expect(await storedOf(other.deviceId)).toEqual({ setup_summary: null });
  // A request names no device: one that tries to is refused, and the other device stays untouched.
  const aimed = await put(mine.request, {
    ...summary,
    deviceId: other.deviceId,
  });
  expect(aimed.response.status).toBe(400);
  expect(await storedOf(other.deviceId)).toEqual({ setup_summary: null });
});

test("a request that is not exactly a setup summary answers 400 and stores nothing", async () => {
  const caller = await deviceSession(2, "setup-installation-strict");
  const bad = (change: r<Record<string, unknown>>) => ({
    ...summary,
    ...change,
  });
  const badFact = (change: r<Record<string, unknown>>) =>
    bad({ facts: [{ ...summary.facts[0], ...change }] });
  const bodies: [string, r<Record<string, unknown>>][] = [
    ["an undeclared key", bad({ userId: "someone" })],
    ["an undeclared fact key", badFact({ title: "Family chat" })],
    ["an unknown fact", badFact({ fact: "chat_titles" })],
    ["an unknown state", badFact({ state: "ready" })],
    ["a free-text code", badFact({ code: "waiting for Mum" })],
    ["a free-text time", badFact({ since: "after lunch" })],
    [
      "a count with a text name",
      badFact({ counts: [{ name: "Mum", value: 1 }] }),
    ],
    [
      "too many counts",
      badFact({
        counts: Array.from({ length: 9 }, (_, index) => ({
          name: `count_${"a".repeat(index)}`,
          value: index,
        })),
      }),
    ],
    ["a repeated fact", bad({ facts: [summary.facts[0], summary.facts[0]] })],
    ["no facts", bad({ facts: [] })],
    ["an unknown network", bad({ network: "telegram" })],
    ["no network", { facts: summary.facts }],
  ];
  for (const [name, body] of bodies) {
    const { response } = await put(caller.request, body);
    expect([name, response.status]).toEqual([name, 400]);
    expect(InvalidDeviceRequest.allows(await response.json())).toBe(true);
  }
  // A path with a query, no body at all, and a body that is a list instead of an object.
  for (const [path, body] of [
    ["/v2/devices/self/setup?device=other", summary],
    ["/v2/devices/self/setup", undefined],
    ["/v2/devices/self/setup", [summary] as unknown as Record<string, unknown>],
  ] as const) {
    const response = await caller.request(path, body, "PUT");
    expect([path, response.status]).toEqual([path, 400]);
    await response.arrayBuffer();
  }
  expect(await storedOf(caller.deviceId)).toEqual({ setup_summary: null });
});

test("a session with no device is told to register, and a caller with no session is signed out", async () => {
  const request = await api.session(0);
  const { response, result } = await put(request, summary);
  // This user's session is not yet bound to a device.
  expect(response.status).toBe(409);
  expect(result).toEqual({ kind: "device_registration_required" });
  const anonymous = await api.anonymous(
    "/v2/devices/self/setup",
    summary,
    "PUT",
  );
  expect(anonymous.status).toBe(401);
  expect(
    type({ kind: "'unauthenticated'" }).allows(await anonymous.json()),
  ).toBe(true);
});

test("a network is written at most once per interval on the API's clock, the refusal says how long to wait, and another network is not held back", async () => {
  const caller = await deviceSession(1, "setup-installation-rate");
  const instagram = {
    network: "instagram",
    facts: [fact("signed_in", "done")],
  };
  const keys = async () =>
    Object.keys(
      JSON.parse((await storedOf(caller.deviceId)).setup_summary!),
    ).sort();
  expect((await put(caller.request, summary)).result).toEqual({
    kind: "stored",
  });
  // Another network of the same device writes at once: each connection has its own clock.
  const beside = await put(caller.request, instagram);
  expect(beside.response.status).toBe(200);
  expect(beside.result).toEqual({ kind: "stored" });
  expect(await keys()).toEqual(["instagram", "whatsapp"]);
  // The same network again is refused with the wait it owes, and stores nothing.
  const refused = await put(caller.request, {
    ...summary,
    facts: [fact("signed_in", "failing", "unauthenticated")],
  });
  expect(refused.response.status).toBe(429);
  expect(refused.result).toEqual({
    kind: "too_soon",
    retryAfterMs: SETUP_SUMMARY_MIN_INTERVAL_MS,
  });
  expect(refused.response.headers.get("retry-after")).toBe(
    String(Math.ceil(SETUP_SUMMARY_MIN_INTERVAL_MS / 1000)),
  );
  const kept = JSON.parse((await storedOf(caller.deviceId)).setup_summary!);
  expect(kept.whatsapp.facts).toEqual(summary.facts);
  await api.advance(SETUP_SUMMARY_MIN_INTERVAL_MS);
  expect((await put(caller.request, summary)).result).toEqual({
    kind: "stored",
  });
});

test("the logs name the device, the outcome and the stuck facts' ids, states and codes, and nothing else", async () => {
  const lines = api.lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter(
      (line) =>
        line.event === "device.setup_stuck" ||
        (line.event === "device.request" && line.kind === "stored"),
    );
  expect(lines.length).toBeGreaterThan(0);
  const stuck = lines.filter((line) => line.event === "device.setup_stuck");
  expect(
    stuck.map((line) => [line.kind, line.state, line.code]).sort(),
  ).toContainEqual(["history_received", "working", "receiving"]);
  expect(stuck.map((line) => line.kind)).not.toContain("signed_in");
  const allowed = new Set([
    "level",
    "service",
    "event",
    "requestId",
    "deviceId",
    "kind",
    "state",
    "code",
  ]);
  for (const line of lines)
    expect(Object.keys(line).filter((key) => !allowed.has(key))).toEqual([]);
});
