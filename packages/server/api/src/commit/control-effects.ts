import type { CommitJob } from "@common/contracts/http/internal/commit";
import type { SourceNetwork } from "@common/contracts/source";
import type { ControlDb } from "@server/common/control-db/client";
import type { EnqueueInput, Job } from "@server/common/control-db/queries/jobs";
import {
  advanceChatProgress,
  flagReplyableTargets,
} from "@server/common/control-db/queries/replyable-targets";
import { historyWindowDone } from "@server/common/control-db/queries/history-status";
import { finishRememberRequest } from "@server/common/control-db/queries/remember-requests";
import { cacheSuggestion } from "@server/common/control-db/queries/suggestion-cache";
import {
  enqueueApplyOutbox,
  markOutboxPending,
} from "@server/common/control-db/queries/tenant-outbox";
import { recordUsage } from "@server/common/control-db/queries/usage";
import { uuidv7 } from "@server/common/platform/ids";
import type { RememberEnd } from "./remember";
import { targetKey } from "@server/common/suggest/target-key";
import type { CompiledQuery } from "kysely";

export type CommitScope = {
  job: r<Job>;
  tenantId: string;
  chatKey: string;
  /** The chat's network and canonical chat; target keys name both (C40). */
  network: SourceNetwork;
  canonicalChatId: string;
  /** A history job's run and the index of the window this commit holds. */
  history?: { runId: string; windowIndex: number };
};

function replyableTargets(
  scope: r<CommitScope>,
  body: r<CommitJob>,
  sentAt: ReadonlyMap<string, number>,
  now: number,
) {
  return body.replyability.map((target) => ({
    targetKey: targetKey({
      network: scope.network,
      canonicalChatId: scope.canonicalChatId,
      sourceMessageId: target.sourceMessageId,
    }),
    network: scope.network,
    canonicalChatId: scope.canonicalChatId,
    sourceMessageId: target.sourceMessageId,
    // The contract only admits targets among the listed source messages.
    sentAt: sentAt.get(target.sourceMessageId)!,
    classifiedAt: now,
  }));
}

function suggestions(
  control: ControlDb,
  scope: r<CommitScope>,
  body: r<CommitJob>,
  now: number,
): CompiledQuery[] {
  return body.suggestions.flatMap((suggestion) =>
    cacheSuggestion(control, {
      id: uuidv7(),
      groupId: suggestion.groupId,
      targetKey: targetKey({
        network: scope.network,
        canonicalChatId: scope.canonicalChatId,
        sourceMessageId: suggestion.sourceMessageId,
      }),
      modelRev: suggestion.modelRev,
      promptRev: suggestion.promptRev,
      accessEpoch: suggestion.accessEpoch,
      options: JSON.stringify(suggestion.options),
      coverage: JSON.stringify(suggestion.coverage),
      createdAt: now,
      generation: scope.job.id,
      dependencies: suggestion.dependencies,
    }),
  );
}

/**
 * The commit's control batch effects (target §5.4 step 3), run under the
 * job's lease guard with its `complete` or `checkpoint`. A replay
 * (`already_committed`) keeps the idempotent ones (insert-only replyability,
 * the forward-only watermark, the attempt's usage and the `apply_outbox`
 * enqueue) and drops its suggestions, which regenerate on a read miss.
 */
export function controlEffects(
  control: ControlDb,
  scope: r<CommitScope>,
  body: r<CommitJob>,
  settled: r<{
    outcome: "committed" | "already_committed";
    /**
     * The tenant batch wrote outbox rows: mark again before the enqueue, so an
     * `apply_outbox` that cleared the first mark before those rows landed
     * cannot leave them unapplied.
     */
    remarkOutbox: boolean;
    /** A remember request's window finished it (P3-18). */
    remember?: RememberEnd;
  }>,
  applyOutbox: r<EnqueueInput["job"]>,
  now: number,
): CompiledQuery[] {
  const { outcome } = settled;
  const sentAt = new Map<string, number>();
  let throughAt = 0;
  for (const message of body.sourceMessages) {
    const at = Date.parse(message.sentAt);
    if (!sentAt.has(message.sourceMessageId))
      sentAt.set(message.sourceMessageId, at);
    throughAt = Math.max(throughAt, at);
  }
  return [
    ...flagReplyableTargets(
      control,
      replyableTargets(scope, body, sentAt, now),
    ),
    // An edit's window reaches back past the watermark's gaps, and a remember request's holds one message and
    // the few before it, so neither moves the watermark.
    ...(scope.job.kind === "source_change" || settled.remember !== undefined
      ? []
      : [
          advanceChatProgress(control, {
            tenantId: scope.tenantId,
            chatKey: scope.chatKey,
            throughSeq: body.windowRef.throughSeq,
            throughAt,
            now,
          }),
        ]),
    ...(outcome === "committed" ? suggestions(control, scope, body, now) : []),
    ...recordUsage(
      control,
      {
        jobId: scope.job.id,
        groupId: scope.job.group_id,
        tenantId: scope.tenantId,
        attempt: scope.job.attempt,
        now,
      },
      body.usage,
    ),
    ...(settled.remarkOutbox
      ? [markOutboxPending(control, scope.tenantId, now)]
      : []),
    ...(settled.remember === undefined
      ? []
      : [finishRememberRequest(control, { ...settled.remember, now })]),
    enqueueApplyOutbox(control, applyOutbox),
    // Idempotent, so a replay that repairs a lost control batch counts the window once.
    ...(scope.history === undefined
      ? []
      : historyWindowDone(control, {
          ...scope.history,
          outcome: "committed",
          now,
        })),
  ];
}
