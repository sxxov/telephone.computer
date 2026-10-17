import type { LocalConnection } from "@common/contracts/connector";
import {
  onStartAndForeground,
  type AppStateEvents,
} from "../../api/foreground";
import type { NativeBridge } from "../../native/read-model";

type Listener = () => void;

const listeners = new Set<Listener>();

/**
 * Hints that paid groups may fund different chats: a selection change on
 * this phone settled, or the change feed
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

/**
 * Wakes every connection's sync service now and each time the app returns to
 * the foreground: the setup checklist's "start" and "foreground" hard triggers
 * (C131), which run each fact again with the backoff of failing facts lifted.
 * Nothing else in the app gives them: a plain return to the app changes no
 * selection and no change feed entry. Returns the function that stops it.
 */
export function resumeOnForeground(
  appState: AppStateEvents,
  bridge: NativeBridge,
  connections: readonly r<LocalConnection>[],
  report: (error: unknown) => void,
): () => void {
  return onStartAndForeground(appState, () => {
    void resumeSync(bridge, connections, report);
  });
}
