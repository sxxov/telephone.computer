import type { LocalConnection } from "@common/contracts/connector";
import type { FactReport } from "../sync/setup-report";
import {
  ensurePushRegistration,
  type PushDeps,
  type PushOutcome,
} from "./registration";
import { PUSH_ERROR, pushFact } from "./setup-fact";

/**
 * Ensures this phone's push registration for each open connection, one task
 * per network at a time (`perNetwork`), and reports the one checklist fact the
 * results make. The result is no longer dropped: a refused or failed
 * registration shows as `failing` with its reason, and the next run (the
 * device registered turning done, a selection change, a link) repairs it. A
 * failure is reported to `onError` and never thrown.
 */
export async function ensureAllPush(
  deps: r<PushDeps>,
  connections: readonly r<LocalConnection>[],
  perNetwork: <T>(network: string, task: () => Promise<T>) => Promise<T>,
  report: (fact: r<FactReport>) => Promise<void>,
  onError: (error: unknown) => void,
): Promise<void> {
  let outcomes: PushOutcome[];
  try {
    outcomes = await Promise.all(
      connections.map((connection: r<LocalConnection>) =>
        perNetwork(connection.network, () =>
          ensurePushRegistration(deps, connection),
        ),
      ),
    );
  } catch (error) {
    onError(error);
    await report(PUSH_ERROR);
    return;
  }
  await report(pushFact(outcomes));
}
