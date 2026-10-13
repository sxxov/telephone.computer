import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { expect, test } from "bun:test";
import {
  callOptions,
  createLlmHarness,
  json,
  lunaReservedCost,
  status,
  textOutput,
} from "../../../support/llm-fake";

const input = {
  participants: [{ id: "p1", name: "", self: false }],
  messages: [
    {
      id: "s1",
      sentAt: "2026-10-12T08:00:00.000Z",
      sender: "p1",
      text: "Can you join us tomorrow?",
    },
  ],
  targets: ["s1"],
};
const answer = { targets: [{ id: "s1", replyable: true }] };
const ok = () => json(textOutput(answer));
const classify = (
  gateway: r<ReturnType<typeof createLlmHarness>["gateway"]>,
  tenantId = "tenant-1",
) =>
  gateway.callStructured("classify_replyability", input, {
    ...callOptions(),
    tenantId,
  });

// The reserved cost of one classify call, measured from its request body.
async function reservedCost(): Promise<number> {
  const probe = createLlmHarness([ok]);
  await classify(probe.gateway);
  const body = await probe.requests[0]!.text();
  return lunaReservedCost(
    Buffer.byteLength(body, "utf8"),
    STRUCTURED_TASKS.classify_replyability.maxOutputTokens,
  );
}

test("429 and 5xx honour Retry-After in seconds, milliseconds and HTTP dates", async () => {
  const harness = createLlmHarness(
    [
      () => status(429, { "retry-after": "2" }),
      () => status(503, { "retry-after-ms": "1500" }),
      (): Response =>
        status(429, {
          "retry-after": new Date(harness.clock.now() + 7_000).toUTCString(),
        }),
      ok,
    ],
    { retry: { attempts: 4 } },
  );
  const result = await classify(harness.gateway);
  expect(result).toMatchObject({ kind: "ok" });
  expect(harness.requests).toHaveLength(4);
  // HTTP dates have whole-second precision.
  expect(harness.delays[0]).toBe(2_000);
  expect(harness.delays[1]).toBe(1_500);
  expect(harness.delays[2]).toBeGreaterThan(6_000);
  expect(harness.delays[2]).toBeLessThanOrEqual(7_000);
}, 5_000);

test("exhausted 429 retries and a Retry-After beyond the cap return rate_limited", async () => {
  const exhausted = createLlmHarness([
    () => status(429, { "retry-after": "1" }),
    () => status(429, { "retry-after": "1" }),
    () => status(429, { "retry-after": "1" }),
  ]);
  expect(await classify(exhausted.gateway)).toMatchObject({
    kind: "rate_limited",
    retryable: true,
    usage: { known: true, costMicros: 0 },
  });
  expect(exhausted.requests).toHaveLength(3);
  expect(exhausted.delays).toEqual([1_000, 1_000]);
  const tooLong = createLlmHarness([
    () => status(429, { "retry-after": "60" }),
  ]);
  expect(await classify(tooLong.gateway)).toMatchObject({
    kind: "rate_limited",
  });
  expect(tooLong.requests).toHaveLength(1);
  expect(tooLong.delays).toEqual([]);
});

test("the breaker opens after 5 consecutive provider errors for 30 s", async () => {
  const replies = [
    ...Array.from({ length: 5 }, () => () => status(503)),
    ok,
    () => status(500),
    () => status(500),
  ];
  const harness = createLlmHarness(replies, { retry: { attempts: 1 } });
  for (let call = 0; call < 5; call++)
    expect(await classify(harness.gateway)).toMatchObject({
      kind: "provider_error",
    });
  expect(harness.requests).toHaveLength(5);
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
    retryable: true,
    usage: { known: true, costMicros: 0 },
  });
  expect(harness.requests).toHaveLength(5);
  expect(harness.logs().at(-1)).toMatchObject({
    code: "breaker_open",
    count: 0,
  });
  harness.clock.advance(29_999);
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
  });
  expect(harness.requests).toHaveLength(5);
  harness.clock.advance(1);
  // The trial request succeeds and closes the breaker.
  expect(await classify(harness.gateway)).toMatchObject({ kind: "ok" });
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
  });
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
  });
  expect(harness.requests).toHaveLength(8);
});

test("a failed trial request reopens the breaker at once", async () => {
  const harness = createLlmHarness(
    Array.from({ length: 6 }, () => () => status(500)),
    { retry: { attempts: 1 } },
  );
  for (let call = 0; call < 5; call++) await classify(harness.gateway);
  harness.clock.advance(30_000);
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
  });
  expect(harness.requests).toHaveLength(6);
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
  });
  expect(harness.requests).toHaveLength(6);
  expect(harness.logs().at(-1)).toMatchObject({ code: "breaker_open" });
});

test("retried 5xx answers count toward the breaker; client errors reset it", async () => {
  const harness = createLlmHarness([
    () => status(500),
    () => status(500),
    () => status(500),
    () => status(500),
    () => status(400),
    () => status(500),
    () => status(500),
    ok,
  ]);
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
  });
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "provider_error",
    retryable: false,
  });
  expect(await classify(harness.gateway)).toMatchObject({ kind: "ok" });
  expect(harness.requests).toHaveLength(8);
});

test("token buckets pace a tenant and leave other tenants alone", async () => {
  const reserved = await reservedCost();
  const harness = createLlmHarness([ok, ok, ok], {
    // One call's reserved cost fits per tenant, but not two.
    buckets: { tenantPerMinute: reserved * 1.5, globalPerMinute: 1_000_000 },
  });
  expect(await classify(harness.gateway, "tenant-a")).toMatchObject({
    kind: "ok",
  });
  expect(harness.delays).toEqual([]);
  // The unspent reserved cost (actual cost 20 micros) is refunded, so a cheap call fits again.
  expect(await classify(harness.gateway, "tenant-a")).toMatchObject({
    kind: "ok",
  });
  expect(harness.delays).toEqual([]);
  expect(await classify(harness.gateway, "tenant-b")).toMatchObject({
    kind: "ok",
  });
  expect(harness.delays).toEqual([]);
});

test("an empty bucket waits for its refill, then returns rate_limited past the cap", async () => {
  const unknownUsage = () => json({ ...textOutput(answer), usage: undefined });
  const reserved = await reservedCost();
  const harness = createLlmHarness([unknownUsage, ok], {
    buckets: { tenantPerMinute: reserved * 1.5, globalPerMinute: 1_000_000 },
  });
  // Unknown usage keeps the whole reserved cost, so the next call must wait.
  expect(await classify(harness.gateway)).toMatchObject({
    kind: "ok",
    usage: { known: false },
  });
  expect(await classify(harness.gateway)).toMatchObject({ kind: "ok" });
  expect(harness.delays).toHaveLength(1);
  // Half a call's reserved cost is missing; the bucket refills 1.5 of them per minute: 20 s.
  expect(harness.delays[0]).toBe(20_000);

  const capped = createLlmHarness([unknownUsage], {
    buckets: { tenantPerMinute: reserved * 1.5, globalPerMinute: 1_000_000 },
    retry: { bucketMaxWaitMs: 10_000 },
  });
  await classify(capped.gateway);
  expect(await classify(capped.gateway)).toMatchObject({
    kind: "rate_limited",
    retryable: true,
    usage: { known: true, costMicros: 0 },
  });
  expect(capped.requests).toHaveLength(1);
  expect(capped.logs().at(-1)).toMatchObject({ code: "bucket_wait" });
});

test("the global bucket paces every tenant", async () => {
  const unknownUsage = () => json({ ...textOutput(answer), usage: undefined });
  const reserved = await reservedCost();
  const harness = createLlmHarness([unknownUsage, ok], {
    buckets: { tenantPerMinute: 1_000_000, globalPerMinute: reserved * 1.5 },
  });
  await classify(harness.gateway, "tenant-a");
  expect(await classify(harness.gateway, "tenant-b")).toMatchObject({
    kind: "ok",
  });
  expect(harness.delays).toHaveLength(1);
});
