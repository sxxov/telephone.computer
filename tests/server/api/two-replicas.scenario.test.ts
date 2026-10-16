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
      // Every step of a new user's first sign-in with a provider's token, from before its handler (0)
      // to the lost response (7), including both inserts of the account transaction (4 and 5).
      signUp: [0, 1, 2, 3, 4, 5, 6, 7],
      // A replica dies inside a tenant provisioning job, holding its lease; the job expires and runs again.
      createGroup: "provision",
      join: "request",
      assign: "request",
      lock: "request",
    },
  });
  expect(result.users).toBe(50);
  expect(result.groups).toBe(10);
  expect(result.assignments).toBe(500);
  expect(result.contendedLocks).toBe(50);
  // Signing in queues nothing: the jobs are the 50 members' tenant provisionings, each run once.
  expect(result.jobs).toBe(50);
  expect(result.retriedJobs).toBeGreaterThan(0);
  expect(result.kills).toHaveLength(12);
  expect(result.durationMs).toBeLessThan(180_000);
}, 180_000);
