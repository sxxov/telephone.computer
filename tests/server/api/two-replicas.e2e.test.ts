import { expect, test } from "bun:test";
import { runTwoReplicaScenario } from "../../support/two-replica-scenario";

test("two API replicas keep every acknowledged write through SIGKILLs at every step of the first sign-in", async () => {
  const result = await runTwoReplicaScenario({
    seed: 7,
    users: 8,
    groupSizes: () => [8, 3],
    chatsPerUser: 2,
    lockUsers: 2,
    lockChatsPerUser: 2,
    kills: {
      // Every step of a new user's first sign-in with a provider's token: 0 before the handler; 1 before
      // its nonce is taken; 2 and 3 after, before the account transaction; 4 and 5 inside it, after the
      // user and after the provider account insert; 6 after its commit, before the session; 7 the lost response.
      signUp: [0, 1, 2, 3, 4, 5, 6, 7],
      // A replica dies inside a tenant provisioning job, holding its lease; the job expires and runs again.
      createGroup: "provision_before",
      join: "request",
      assign: undefined,
      lock: "request",
    },
  });
  expect(result.users).toBe(8);
  expect(result.assignments).toBe(16);
  expect(result.contendedLocks).toBe(4);
  expect(result.retriedJobs).toBeGreaterThan(0);
  expect(result.kills).toHaveLength(11);
}, 60_000);
