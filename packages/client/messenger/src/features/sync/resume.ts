import type { LocalConnection } from "@common/contracts/connector";
import type { NativeBridge } from "../../native/read-model";

type Listener = () => void;

const listeners = new Set<Listener>();

/**
 * Hints that paid groups may fund different chats: a selection change on
 * this phone settled, which also registered this phone, or the change feed
 * reported a group's chats or entitlement changed elsewhere (C120). A sync
 * service halted on `device_unregistered` runs again (M2f), and chats it
 * parked because no paid group funded them are asked about again (M3c), at
 * once, with no restart and no polling. The sync of every linked connection
 * listens.
 */
export const selectionHints = {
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
 * Passes the hint to each connection's sync service, which lifts only the
 * `device_unregistered` halt and its unfunded chats' parking. A failed hint
 * is reported and leaves the others unaffected.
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
