import type { LocalConnection } from "@common/contracts/connector";
import * as Sentry from "@sentry/react-native";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useReadModel } from "../../native/context";
import { useLinkedAccounts } from "../connections/api";
import { usePaidAccount, useUsableGroups } from "../groups/api";
import { setupReports } from "./setup-reports";
import { spaceFact } from "./space-fact";
import {
  invalidateSetupStatus,
  newlyStuck,
  setupStatusOf,
  setupStatusQuery,
  type SetupFact,
  type SetupStatus,
} from "./setup-status";

/**
 * The setup checklist of this phone, read from the sync service of each open
 * connector and read again whenever the service says a fact changed, never by
 * polling. Account facts follow the union rule: done when any connection says
 * so, otherwise the state that asks the most of the person (`unionFacts`).
 *
 *     const { ready, facts, connections } = useSetupStatus();
 *     const device = findFact(facts, "device_registered");
 *     const history = connections.map((each) => findFact(each.facts, "history_received"));
 *
 * Reading is all it does: the app reports the facts it owns through
 * `setupReports` (sync/setup-reports.ts), and the sync service repairs the rest.
 */
export function useSetupStatus(): SetupStatus {
  const { bridge, subscribeSetup } = useReadModel();
  const { connections } = useLinkedAccounts();
  const cache = useQueryClient();
  const reads = useQueries({
    queries: connections.map((connection: r<LocalConnection>) =>
      setupStatusQuery(bridge, connection),
    ),
  });
  useEffect(() => {
    const subscription = subscribeSetup((change) => {
      void invalidateSetupStatus(cache, change);
    });
    return () => subscription.remove();
  }, [subscribeSetup, cache]);
  const answered = reads.map((read) => read.dataUpdatedAt).join(",");
  const settled = reads.map((read) => read.isPending).join(",");
  // `reads` is a new array on every render; what it answered is `answered`.
  return useMemo(
    () => setupStatusOf(connections, reads),
    [connections, answered, settled],
  );
}

const reportedStuck = new Set<string>();

/** The error behind `setup.stuck`: a fact past its budget, named by its id and reason code, never by content. */
class SetupStuckError extends Error {
  constructor(fact: string, code: string | null) {
    super(`Setup fact ${fact} is stuck: ${code ?? "no_code"}`);
    this.name = "setup.stuck";
  }
}

/**
 * Reports `setup.stuck` once for each fact that is past its budget, again
 * only when it enters another state or reason. The screens show the reason and
 * the fix; this is the report for us (content-free).
 */
export function useReportSetupStuck(facts: readonly r<SetupFact>[]): void {
  useEffect(() => {
    for (const fact of newlyStuck(facts, reportedStuck))
      Sentry.captureException(new SetupStuckError(fact.fact, fact.code));
  }, [facts]);
}

/**
 * Reports the Space fact to the sync services while signed in. The list is the
 * one the Chats tabs read, so a Space the API made active, a refresh from the
 * change feed and a Space made on another device all reach it (C120).
 */
export function useReportSpaceFact(): void {
  const paid = usePaidAccount();
  const groups = useUsableGroups(paid);
  const fact =
    paid.kind === "ready" ? spaceFact(groups.items, groups.settled) : null;
  const key = fact === null ? "" : JSON.stringify(fact);
  useEffect(() => {
    if (fact !== null) void setupReports.report(fact);
    // `key` stands for the fact; the object is new on every render.
  }, [key]);
}
