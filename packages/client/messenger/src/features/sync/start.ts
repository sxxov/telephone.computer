import type { LocalConnection } from "@common/contracts/connector";

/** The part of the connector runtime that starts and stops the sync service. */
interface SyncRuntime {
  startSync(network: string, origin: string, appVersion: string): Promise<void>;
  stopSync(network: string): Promise<void>;
}

export type SyncStart = {
  readonly runtime: SyncRuntime;
  /**
   * This phone's installation id, created in the keychain when it has none:
   * the sync service reads it from there itself (C131), so it must exist
   * before the service starts.
   */
  readonly installationId: () => Promise<string>;
  readonly origin: string;
  readonly appVersion: string;
  readonly report: (error: unknown) => void;
};

/**
 * Starts the sync service of every open connector, linked or not, while an
 * account is signed in, and stops them on sign-out. The service keeps the
 * setup checklist (device registration included), so it runs from the first
 * start signed in and not only once an account is linked. A start with an
 * unchanged session is a no-op in Go. A service that does not start stays
 * stopped and its status says so; the cause is reported, and the others are
 * unaffected.
 */
export async function runSync(
  start: r<SyncStart>,
  connections: readonly r<LocalConnection>[],
  signedIn: boolean,
  signal: AbortSignal,
): Promise<void> {
  if (!signedIn) {
    await Promise.all(
      connections.map((connection: r<LocalConnection>) =>
        start.runtime.stopSync(connection.network).catch(start.report),
      ),
    );
    return;
  }
  try {
    await start.installationId();
  } catch (error) {
    // Without the keychain item the service could not read the id either.
    start.report(error);
    return;
  }
  // A newer start (or a sign-out) took over while the keychain answered.
  if (signal.aborted) return;
  await Promise.all(
    connections.map((connection: r<LocalConnection>) =>
      start.runtime
        .startSync(connection.network, start.origin, start.appVersion)
        .catch(start.report),
    ),
  );
}
