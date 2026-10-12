import { expect, test } from "bun:test";
import { runTwoReplicaScenario } from "../../support/two-replica-scenario";

test("two-replicas-50: replicas sharing one control DB keep every acknowledged write through seeded SIGKILLs", async () => {
  const result = await runTwoReplicaScenario({
    seed: 11,
    users: 50,
    // Group 0 holds every user and group 1 the minimum; the rest take seeded sizes.
    groupSizes: (driver) => [
      50,
      5,
      ...Array.from({ length: 8 }, () => driver.between(5, 50)),
    ],
    chatsPerUser: 10,
    lockUsers: 10,
    lockChatsPerUser: 5,
    kills: {
      // A mail job, then every control-DB call of the sign-up transaction and its mail job.
      signUp: ["mail", 0, 1, 2, 3, 4, 5, 6],
      verify: "request",
      createGroup: "request",
      join: "request",
      assign: "request",
      lock: "request",
    },
  });
  expect(result.users).toBe(50);
  expect(result.groups).toBe(10);
  expect(result.assignments).toBe(500);
  expect(result.contendedLocks).toBe(50);
  expect(result.jobs).toBeGreaterThanOrEqual(200);
  expect(result.kills).toHaveLength(13);
  expect(result.durationMs).toBeLessThan(180_000);
}, 180_000);
