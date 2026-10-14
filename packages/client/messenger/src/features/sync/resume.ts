import type { LocalConnection } from "@common/contracts/connector";
import type { NativeBridge } from "../../native/read-model";

type Listener = () => void;

const listeners = new Set<Listener>();

/**
 * Hints that this phone's registration committed. A sync service halts on
 * `device_unregistered` until the phone registers; the hint wakes it at
 * once, with no restart and no polling (M2f). The sync of every linked
 * connection listens.
 */
export const registrationHints = {
  emit: () => {
    for (const listener of listeners) listener();
  },
  subscribe: (listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/**
 * Passes the hint to each connection's sync service; a service in any state
 * but `device_unregistered` is left as it is. A failed hint is reported and
 * leaves the others unaffected.
 */
export async function resumeSync(
  bridge: NativeBridge,
  connections: readonly r<LocalConnection>[],
  report: (error: unknown) => void,
): Promise<void> {
  await Promise.all(
    connections.map((connection: r<LocalConnection>) =>
      bridge
        .resumeSync({
          network: connection.network,
          connectionId: connection.connectionId,
          generation: connection.generation,
        })
        .then(
          () => undefined,
          (error: unknown) => report(error),
        ),
    ),
  );
}
