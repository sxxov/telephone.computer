import { createLogger } from "@server/common/platform/logger";
import { startApiCluster, type KillRecord } from "./api-cluster";
import { assertTwoReplicaState } from "./two-replica-assertions";
import {
  makeAccounts,
  requestVerification,
  signIn,
  signUp,
  verify,
} from "./two-replica-auth";
import {
  addMembers,
  assignChats,
  createGroups,
  planAssignments,
  planGroups,
  seedGroupInputs,
} from "./two-replica-groups";
import {
  contendLocks,
  expireLocks,
  registerDevices,
} from "./two-replica-locks";
import { LoadDriver, type PhaseKill } from "./two-replica-ops";

// Manual-clock milliseconds; the driver advances the shared clock past them explicitly.
const LEASE_MS = 1000;
const LOCK_TTL_MS = 1000;

export type TwoReplicaPlan = {
  seed: number;
  users: number;
  groupSizes: (driver: r<LoadDriver>) => readonly number[];
  chatsPerUser: number;
  lockUsers: number;
  lockChatsPerUser: number;
  kills: {
    // One sign-up batch per entry, so several kill points cover the account transaction.
    signUp: readonly PhaseKill[];
    verify: PhaseKill;
    createGroup: PhaseKill;
    join: PhaseKill;
    assign: PhaseKill;
    lock: PhaseKill;
  };
};

async function runLoad(
  driver: r<LoadDriver>,
  control: Parameters<typeof seedGroupInputs>[0],
  plan: r<TwoReplicaPlan>,
) {
  const accounts = makeAccounts(driver.cluster, plan.users);
  const batches = plan.kills.signUp.length;
  for (const [batch, kill] of plan.kills.signUp.entries())
    await signUp(
      driver,
      accounts.filter((account) => account.index % batches === batch),
      kill,
    );
  await requestVerification(driver, accounts);
  await verify(driver, accounts, plan.kills.verify);
  const users = await signIn(driver, accounts);
  const plans = planGroups(driver, users, plan.groupSizes(driver));
  const chats = await seedGroupInputs(control, users, plans, plan.chatsPerUser);
  const groups = await createGroups(driver, plans, plan.kills.createGroup);
  await addMembers(driver, groups, plan.kills.join);
  const assignments = planAssignments(driver, groups, users, chats);
  await assignChats(driver, assignments, plan.kills.assign);
  const lockUsers = users.slice(0, plan.lockUsers);
  const devices = await registerDevices(driver, lockUsers);
  const races = lockUsers.flatMap((user) =>
    assignments
      .filter((assignment) => assignment.user === user)
      .slice(0, plan.lockChatsPerUser)
      .map((assignment) => ({
        user,
        chatKey: assignment.chatKey,
        devices: devices.get(user.userId)!,
      })),
  );
  const contended = await contendLocks(driver, races, plan.kills.lock);
  const lockEvents = await expireLocks(driver, contended);
  await driver.cluster.drain();
  return { users, groups, assignments, races, lockEvents };
}

type ScenarioResult = {
  durationMs: number;
  kills: readonly KillRecord[];
} & Record<string, unknown>;

// Evidence lines: each kill point reached, each operation's outcomes and the load counts.
function logScenario(result: r<ScenarioResult>, driver: r<LoadDriver>) {
  const logger = createLogger({ service: "test", strict: true });
  for (const kill of result.kills)
    logger.info("cluster.scenario_kill", {
      kind: kill.point,
      count: kill.calls,
    });
  for (const [name, counters] of driver.counters)
    for (const [state, count] of Object.entries(counters))
      logger.info("cluster.scenario_operation", { kind: name, state, count });
  for (const [kind, count] of Object.entries(result))
    if (typeof count === "number" && kind !== "durationMs")
      logger.info("cluster.scenario_load", { kind, count });
  logger.info("cluster.scenario_completed", {
    count: result.kills.length,
    durationMs: result.durationMs,
  });
}

export async function runTwoReplicaScenario(plan: r<TwoReplicaPlan>) {
  const started = performance.now();
  const { cluster, control, cleanup } = await startApiCluster({
    seed: plan.seed,
    now: 1000,
    leaseMs: LEASE_MS,
    lockTtlMs: LOCK_TTL_MS,
  });
  try {
    const driver = new LoadDriver(cluster, plan.seed);
    const state = await runLoad(driver, control, plan);
    const jobs = await assertTwoReplicaState(control, state, driver);
    await cluster.stop();
    const result = {
      durationMs: performance.now() - started,
      users: state.users.length,
      groups: state.groups.length,
      members: state.groups.reduce(
        (sum, group) => sum + group.members.length + 1,
        0,
      ),
      assignments: state.assignments.length,
      contendedLocks: state.races.length,
      ...jobs,
      kills: cluster.kills,
      counters: Object.fromEntries(driver.counters),
    };
    logScenario(result, driver);
    return result;
  } finally {
    await cluster.abort();
    await cleanup();
  }
}
