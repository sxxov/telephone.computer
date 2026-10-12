import { createCapability } from "@server/common/jobs/capability";
import { expect, test } from "bun:test";
import { createManualClock } from "../../../support/clock";

test("capabilities authenticate the job, machine and expiry tuple", () => {
  const clock = createManualClock(1000);
  const capability = createCapability("s".repeat(32), clock);
  const claims = { jobId: "job-1", machineId: "machine-1", expiresAt: 1100 };
  const token = capability.mint(claims);
  expect(
    capability.verify({
      token,
      jobId: claims.jobId,
      machineId: claims.machineId,
    }),
  ).toBe(true);
  for (const input of [
    { token, jobId: "job-2", machineId: claims.machineId },
    { token, jobId: claims.jobId, machineId: "machine-2" },
    {
      token: token.replace("1100.", "1200."),
      jobId: claims.jobId,
      machineId: claims.machineId,
    },
    {
      token: `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`,
      jobId: claims.jobId,
      machineId: claims.machineId,
    },
    { token: `${token}\n`, jobId: claims.jobId, machineId: claims.machineId },
    { token: "malformed", jobId: claims.jobId, machineId: claims.machineId },
    { token, jobId: claims.jobId, machineId: claims.machineId, extra: true },
  ])
    expect(capability.verify(input)).toBe(false);
  expect(
    createCapability("t".repeat(32), clock).verify({
      token,
      jobId: claims.jobId,
      machineId: claims.machineId,
    }),
  ).toBe(false);
  clock.set(1100);
  expect(
    capability.verify({
      token,
      jobId: claims.jobId,
      machineId: claims.machineId,
    }),
  ).toBe(false);
});

test("capability issuance and verification reject unsafe boundaries", () => {
  const clock = createManualClock(10);
  for (const secret of ["short", `${"s".repeat(32)}\n`, `${"s".repeat(32)}\r`])
    expect(() => createCapability(secret, clock)).toThrow();
  const capability = createCapability("s".repeat(32), clock);
  for (const expiresAt of [0, 10, -1, 10.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() =>
      capability.mint({ jobId: "job-1", machineId: "machine-1", expiresAt }),
    ).toThrow();
  expect(() =>
    capability.mint({ jobId: "bad id", machineId: "machine-1", expiresAt: 11 }),
  ).toThrow();
  for (const token of [
    `machine-1.9007199254740992.${"0".repeat(64)}`,
    `machine-1.01100.${"0".repeat(64)}`,
    `machine-1.1100.${"0".repeat(63)}`,
    `machine-1.1100.${"A".repeat(64)}`,
    `.1100.${"0".repeat(64)}`,
    `1100.${"0".repeat(64)}`,
    `${"m".repeat(129)}.1100.${"0".repeat(64)}`,
    "x".repeat(10000),
  ])
    expect(
      capability.verify({ token, jobId: "job-1", machineId: "machine-1" }),
    ).toBe(false);
  expect(capability.verify(null)).toBe(false);
  expect(
    capability.verify({ token: 1, jobId: "job-1", machineId: "machine-1" }),
  ).toBe(false);
});

test("a capability names its machine, so the API authenticates a job call from the token alone", () => {
  const clock = createManualClock(1000);
  const capability = createCapability("s".repeat(32), clock);
  // Machine ids may contain dots; the token is split from the right.
  const machineId = "pool.machine-1";
  const token = capability.mint({ jobId: "job-1", machineId, expiresAt: 1100 });
  expect(token.startsWith(`${machineId}.1100.`)).toBe(true);
  expect(capability.authenticate({ token, jobId: "job-1" })).toBe(machineId);
  expect(capability.authenticate({ token, jobId: "job-2" })).toBeNull();
  expect(
    capability.authenticate({
      token: token.replace(machineId, "pool.machine-2"),
      jobId: "job-1",
    }),
  ).toBeNull();
  expect(
    capability.authenticate({ token, jobId: "job-1", extra: 1 }),
  ).toBeNull();
  expect(capability.authenticate("token")).toBeNull();
  clock.set(1100);
  expect(capability.authenticate({ token, jobId: "job-1" })).toBeNull();
});
