import type { JobStreamState } from "@common/contracts/native/jobs";
import type { SyncStatusChange } from "@common/contracts/native/sync";
import type { CanonicalChatRef } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import type { AppApi } from "../../api/app";
import { useApi } from "../../api/context";
import type { DraftStore } from "../../data/drafts";
import {
  ASK_PAUSE_MS,
  SUGGESTION_PREPARE_BUDGET_MS,
  SUGGESTION_READ_BUDGET_MS,
  SUGGESTION_REFRESH_MIN_MS,
  SUGGESTION_STALE_MS,
} from "../../limits";
import { subscribeSyncStatusChange } from "../../native/bridge";
import { useReadModel } from "../../native/context";
import type { ReadConnection, ReadModel } from "../../native/read-model";
import { reportStuck } from "../../stuck-report";
import { systemTimers } from "../../timers";
import { useWaitBudget } from "../../useWaitBudget";
import { usePaidAccount } from "../groups/api";
import { FIRST_SUGGESTION_READY } from "../sync/setup-report";
import { setupReports } from "../sync/setup-reports";
import {
  Refinements,
  type AskState,
  type RefinementInput,
} from "./refinements";
import {
  readSuggestion,
  requestRefinement,
  type SuggestionTarget,
} from "./requests";
import { RefreshThrottle, isAbout } from "./refresh";
import { slotView, slotWait, type SlotView } from "./slot";

/** How long each wait of a slot may last before it says so and offers a retry. */
const SLOT_BUDGETS = {
  read: SUGGESTION_READ_BUDGET_MS,
  prepare: SUGGESTION_PREPARE_BUDGET_MS,
} as const;

const jobKeys = {
  connection: (connection: r<ReadConnection>) =>
    [
      "jobStream",
      connection.network,
      connection.connectionId,
      connection.generation,
    ] as const,
  stream: (connection: r<ReadConnection>, jobId: string) =>
    [...jobKeys.connection(connection), jobId] as const,
};

/**
 * A sync status hint may mean a job the sync service streams ended: its
 * stream is read again, unless it already ended.
 */
export function invalidateJobStreams(
  cache: QueryClient,
  change: r<SyncStatusChange>,
): Promise<void> {
  return cache.invalidateQueries({
    queryKey: jobKeys.connection(change),
    predicate: (query: r<{ state: { data: unknown } }>) => {
      const data = query.state.data as JobStreamState | undefined;
      return data?.state !== "done" && data?.state !== "failed";
    },
  });
}

/** The chat a suggestion slot shows targets of, in one paid group. */
export type SuggestionScope = {
  readonly groupId: string;
  /** The read model's key of the chat; the API matches it to the target (C45). */
  readonly chatKey: string;
  readonly connection: ReadConnection;
  readonly chat: CanonicalChatRef;
};

/**
 * A message the sync service has not reached is read again when it reports
 * progress for this phone's connection, at most once per interval. `identity`
 * names the slot's read, so a slot that moves to another target starts afresh.
 */
function useReadAgainOnProgress(
  active: boolean,
  connection: r<ReadConnection>,
  identity: string,
  readAgain: () => void,
): void {
  useEffect(() => {
    if (!active) return;
    const throttle = new RefreshThrottle(
      systemTimers,
      SUGGESTION_REFRESH_MIN_MS,
      readAgain,
    );
    const hints = subscribeSyncStatusChange(
      ConnectorRuntime,
      (change: r<SyncStatusChange>) => {
        if (isAbout(change, connection)) throttle.hint();
      },
    );
    return () => {
      hints.remove();
      throttle.stop();
    };
  }, [
    active,
    identity,
    connection.network,
    connection.connectionId,
    connection.generation,
  ]);
}

/** Whether the wait the slot is in has outlasted its budget; asking again (`asked`) starts the wait over. */
function useSlotOverdue(waiting: r<SlotView>, asked: number): boolean {
  return useWaitBudget(
    SLOT_BUDGETS,
    slotWait(waiting),
    asked,
    (phase: "read" | "prepare", waitedMs: number) =>
      reportStuck({
        step: phase === "read" ? "suggestions_read" : "suggestions_prepare",
        code: "no_answer",
        durationMs: waitedMs,
      }),
  );
}

/**
 * Reads a target's suggestion. The first one read as ready is the checklist's
 * last fact (C131); a repeat costs nothing.
 */
async function readNoting(
  client: Parameters<typeof readSuggestion>[0],
  groupId: string,
  chatKey: string,
  target: r<SuggestionTarget>,
  signal: AbortSignal,
) {
  const read = await readSuggestion(client, groupId, chatKey, target, signal);
  if (read.kind === "ready") void setupReports.report(FIRST_SUGGESTION_READY);
  return read;
}

/**
 * One target's suggestion slot: the group's common options (P3-06). A
 * pending read asks the sync service to stream the target to the `suggest`
 * job, and reads the options again once that job ends; the app holds no
 * streaming logic (AP-21).
 */
export function useSuggestionSlot(
  scope: r<SuggestionScope>,
  target: r<SuggestionTarget>,
): { view: SlotView; retry(): void } {
  const paid = usePaidAccount();
  const account = paid.kind === "ready" ? paid.account : null;
  const { bridge } = useReadModel();
  const cache = useQueryClient();
  // Asking again starts the wait over, so its budget does too.
  const [asked, setAsked] = useState(0);
  const key = [
    "suggestions",
    account?.userId ?? "",
    scope.groupId,
    scope.chatKey,
    target.targetKey,
  ] as const;
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => {
      if (account === null) throw new Error("Suggestions need an account");
      return readNoting(
        account.api.client,
        scope.groupId,
        scope.chatKey,
        target,
        signal,
      );
    },
    enabled: account !== null,
    staleTime: SUGGESTION_STALE_MS,
  });
  const jobId = read.data?.kind === "pending" ? read.data.jobId : null;
  const job = useQuery({
    queryKey: jobKeys.stream(scope.connection, jobId ?? ""),
    // Asking again for the same job only reads its stream (native/jobs.ts).
    queryFn: () =>
      bridge.streamJob({
        network: scope.connection.network,
        connectionId: scope.connection.connectionId,
        generation: scope.connection.generation,
        jobId: jobId ?? "",
        kind: "suggest",
        accountId: scope.chat.accountId,
        conversationId: scope.chat.conversationId,
        targetMessageId: target.messageId,
        draft: null,
      }),
    enabled: jobId !== null,
    staleTime: Infinity,
  });
  const ended = job.data?.state === "done";
  useEffect(() => {
    // The job cached the options: read them once more.
    if (ended) void cache.invalidateQueries({ queryKey: key });
  }, [ended, jobId]);
  useReadAgainOnProgress(
    read.data?.kind === "not_processed",
    scope.connection,
    key.join("/"),
    () => void cache.invalidateQueries({ queryKey: key }),
  );
  const input = {
    read: read.data,
    readFailed: read.isError,
    job: job.data,
    rereading: ended && job.dataUpdatedAt > read.dataUpdatedAt,
    overdue: false,
  };
  const waiting = slotView(input);
  const overdue = useSlotOverdue(waiting, asked);
  return {
    view: overdue ? slotView({ ...input, overdue: true }) : waiting,
    retry: () => {
      setAsked((count: number) => count + 1);
      void cache.resetQueries({ queryKey: key });
      // A job that never ended is asked about again with the read.
      if (jobId !== null)
        void cache.resetQueries({
          queryKey: jobKeys.stream(scope.connection, jobId),
        });
    },
  };
}

const refinementsByDrafts = new WeakMap<r<DraftStore>, Refinements>();

/** The process's one Ask state per draft store: an ask outlives the sheet that started it until the sheet clears it. */
function refinementsFor(
  drafts: r<DraftStore>,
  api: AppApi | null,
  readModel: ReadModel,
): Refinements {
  const existing = refinementsByDrafts.get(drafts);
  if (existing !== undefined) return existing;
  const created = new Refinements(
    drafts,
    {
      request: (body, signal) => {
        if (api === null) throw new Error("Asking needs the API");
        return requestRefinement(api.client, body, signal);
      },
      stream: (request) => readModel.bridge.streamJob(request),
      read: (request) => readModel.bridge.readJobStream(request),
      onError: (error: unknown) => Sentry.captureException(error),
    },
    systemTimers,
    ASK_PAUSE_MS,
  );
  refinementsByDrafts.set(drafts, created);
  return created;
}

/**
 * The reply sheet's Ask field for one chat's draft (C137), on P3-07's refine
 * request: `ask` as the person types (sent once they pause), `now` from the
 * keyboard's return key, `clear` when the sheet goes. Its state comes from
 * the refinements, which read the job's stream again after each sync status
 * hint.
 */
export function useRefinement(
  drafts: r<DraftStore>,
  owner: string,
  chat: r<CanonicalChatRef>,
): {
  state: AskState;
  ask(input: r<Omit<RefinementInput, "owner" | "chat">>): void;
  now(input: r<Omit<RefinementInput, "owner" | "chat">>): void;
  clear(): void;
} {
  const refinements = refinementsFor(drafts, useApi(), useReadModel());
  useEffect(() => {
    void refinements.check();
    const hints = subscribeSyncStatusChange(
      ConnectorRuntime,
      () => void refinements.check(),
    );
    return () => hints.remove();
  }, [refinements]);
  const state = useSyncExternalStore(
    (listener: () => void) => refinements.subscribe(listener),
    () => refinements.state(owner, chat),
  );
  return {
    state,
    ask: (input) => refinements.ask({ ...input, owner, chat }),
    now: (input) => refinements.now({ ...input, owner, chat }),
    clear: () => refinements.clear(owner, chat),
  };
}
