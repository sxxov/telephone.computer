import { expect, test } from "bun:test";
import { runTwoReplicaScenario } from "../../support/two-replica-scenario";

test("two API replicas keep every acknowledged write through SIGKILLs at every sign-up step", async () => {
  const result = await runTwoReplicaScenario({
    seed: 7,
    users: 8,
    groupSizes: () => [8, 3],
    chatsPerUser: 2,
    lockUsers: 2,
    lockChatsPerUser: 2,
    kills: {
      // A mail job, then each control-DB call of the sign-up transaction and its mail job.
      signUp: ["mail", 1, 2, 3, 4, 5, 6],
      verify: undefined,
      createGroup: undefined,
      join: "request",
      assign: undefined,
      lock: "request",
    },
  });
  expect(result.users).toBe(8);
  expect(result.assignments).toBe(16);
  expect(result.contendedLocks).toBe(4);
  expect(result.kills).toHaveLength(9);
}, 60_000);
