import { createFlyReplayRouter } from "@server/api/adapters/fly-replay";
import { streamRetryAfter } from "@server/api/routes/job-stream";
import { expect, test } from "bun:test";

const policy = {
  maxMachines: 8,
  startingSeconds: 1,
  perPoolSeconds: 5,
  maxSeconds: 60,
};

test("a waiting device asks again sooner when its machine is starting than when it waits behind full pools", () => {
  expect(streamRetryAfter({ kind: "worker_starting" }, policy)).toBe(1);
  const queued = (position: number) =>
    streamRetryAfter({ kind: "queued", position }, policy);
  expect([1, 8, 9, 16, 17, 81, 10_000].map(queued)).toEqual([
    1, 1, 6, 6, 11, 51, 60,
  ]);
});

test("the Fly router replays the upgrade to the job's machine in the worker app", async () => {
  const outcome = await createFlyReplayRouter("workers-app").route(
    new Request("https://api.example/v2/jobs/job-1/stream"),
    { jobId: "job-1", machineId: "3d8d9e7b" },
    undefined,
  );
  if (outcome.kind !== "routed") throw new Error("Expected a replay");
  expect(outcome.response.headers.get("fly-replay")).toBe(
    "app=workers-app;instance=3d8d9e7b",
  );
});
