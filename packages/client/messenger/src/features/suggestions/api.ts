import type { JobStreamState } from "@common/contracts/native/jobs";
import type { SyncStatusChange } from "@common/contracts/native/sync";
import type { CanonicalChatRef } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import type { AppApi } from "../../api/app";
import { useApi } from "../../api/context";
import type { DraftStore } from "../../data/drafts";
import { SUGGESTION_STALE_MS } from "../../limits";
import { subscribeSyncStatusChange } from "../../native/bridge";
import { useReadModel } from "../../native/context";
import type { ReadConnection, ReadModel } from "../../native/read-model";
import { usePaidAccount } from "../groups/api";
import {
  Refinements,
  type RefinementInput,
  type RefinementState,
} from "./refinements";
import {
  readSuggestion,
  requestRefinement,
  type SuggestionTarget,
} from "./requests";
import { slotView, type SlotView } from "./slot";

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
      return readSuggestion(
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
  return {
    view: slotView({
      read: read.data,
      readFailed: read.isError,
      job: job.data,
      rereading: ended && job.dataUpdatedAt > read.dataUpdatedAt,
    }),
    retry: () => void cache.resetQueries({ queryKey: key }),
  };
}

const refinementsByDrafts = new WeakMap<r<DraftStore>, Refinements>();

/** The process's one wand state per draft store: a refinement outlives its screen. */
function refinementsFor(
  drafts: r<DraftStore>,
  api: AppApi | null,
  readModel: ReadModel,
): Refinements {
  const existing = refinementsByDrafts.get(drafts);
  if (existing !== undefined) return existing;
  const created = new Refinements(drafts, {
    request: (body) => {
      if (api === null) throw new Error("Refinement needs the API");
      return requestRefinement(api.client, body);
    },
    stream: (request) => readModel.bridge.streamJob(request),
    read: (request) => readModel.bridge.readJobStream(request),
    onError: (error: unknown) => Sentry.captureException(error),
  });
  refinementsByDrafts.set(drafts, created);
  return created;
}

/**
 * The magic wand of one chat's composer (P3-07). Its state comes from the
 * refinements, which read the job's stream again after each sync status hint.
 */
export function useRefinement(
  drafts: r<DraftStore>,
  owner: string,
  chat: r<CanonicalChatRef>,
): {
  state: RefinementState;
  start(input: r<Omit<RefinementInput, "owner" | "chat">>): void;
  dismiss(): void;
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
    start: (input) => void refinements.start({ ...input, owner, chat }),
    dismiss: () => refinements.dismiss(owner, chat),
  };
}
