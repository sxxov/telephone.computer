import { type } from "arktype";

// A request carrying this header pauses at its seeded kill point so the driver can SIGKILL it.
export const KILL_POINT_HEADER = "x-test-kill-point";
// Every replica response names the answering process.
export const REPLICA_HEADER = "x-test-replica-pid";

const Id = type("number.integer >= 0");
export const KillPoint = type(
  "'received' | 'statement' | 'handled' | 'provision_before' | 'provision_after'",
);
export type KillPoint = typeof KillPoint.infer;

export const ClusterReplicaOptions = type({
  "+": "reject",
  now: "number.integer >= 0",
  seed: "number.integer > 0",
  leaseMs: "number.integer > 0",
  lockTtlMs: "number.integer > 0",
});
export type ClusterReplicaOptions = typeof ClusterReplicaOptions.infer;

export const ClusterCommand = type({
  "+": "reject",
  kind: "'tick'",
  id: Id,
  now: "number.integer >= 0",
}).or({
  "+": "reject",
  kind: "'arm_provision'",
  id: Id,
  point: "'provision_before' | 'provision_after'",
});
export type ClusterCommand = typeof ClusterCommand.infer;

export const ClusterEvent = type({
  "+": "reject",
  event: "'ready'",
  port: "number.integer > 0",
})
  .or({ "+": "reject", event: "'done'", id: Id })
  .or({ "+": "reject", event: "'paused'", point: KillPoint, calls: Id });
export type ClusterEvent = typeof ClusterEvent.infer;

export function sendClusterEvent(event: r<ClusterEvent>) {
  if (process.send === undefined)
    throw new Error("Cluster replica requires IPC");
  process.send(event);
}
