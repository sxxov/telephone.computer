import type { ListReplyableResult } from "@common/contracts/http/groups";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { call } from "../groups/requests";
import { groupRoutes, type ReplyableRange } from "../groups/routes";

type Listed = Extract<ListReplyableResult, { kind: "replyable" }>;
type ListedItem = Listed["items"][number];

/** One replyable message: its suggestion target key and when it was sent. */
export type ReplyableTarget = {
  readonly sourceMessageId: string;
  readonly targetKey: string;
  readonly sentAt: string;
};

/** One page of a chat's replyable targets, as the API returned it (P2-06). */
export type ReplyablePage =
  | {
      kind: "replyable";
      accessEpoch: number;
      /** The replyable messages, oldest first. */
      targets: readonly ReplyableTarget[];
      next: string | null;
      /** How far the chat's windows were processed; null before any was. */
      processedThroughAt: string | null;
    }
  | { kind: "not_authorized" | "access_changed" };

/** Reads one page; only the declared fields are kept (target §8). */
async function readReplyablePage(
  client: ApiClient,
  groupId: string,
  range: r<ReplyableRange>,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<ReplyablePage> {
  const body = await call(
    client,
    groupRoutes.replyable(groupId, range, cursor),
    undefined,
    signal,
  );
  if (body.kind !== "replyable") return { kind: body.kind };
  return {
    kind: "replyable",
    accessEpoch: body.accessEpoch,
    targets: body.items.map((item: r<ListedItem>) => ({
      sourceMessageId: item.sourceMessageId,
      targetKey: item.targetKey,
      sentAt: item.sentAt,
    })),
    next: body.next,
    processedThroughAt: body.watermark?.processedThroughAt ?? null,
  };
}

/**
 * The time range the loaded timeline covers: its oldest message's time to
 * just after its newest. Null while no message has a readable time.
 */
export function timelineRange(
  chatKey: string,
  events: readonly r<TimelineEvent>[],
): ReplyableRange | null {
  let oldest = Number.POSITIVE_INFINITY;
  let newest = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    const at = Date.parse(event.sentAt);
    if (Number.isNaN(at)) continue;
    oldest = Math.min(oldest, at);
    newest = Math.max(newest, at);
  }
  if (!Number.isFinite(oldest)) return null;
  return {
    chatKey,
    from: new Date(oldest).toISOString(),
    to: new Date(newest + 1).toISOString(),
  };
}

/**
 * The replyable targets of pages read at one access epoch, by source message
 * id; none once it changed.
 */
export function replyableTargets(
  pages: readonly r<ReplyablePage>[],
): ReadonlyMap<string, ReplyableTarget> {
  const first = pages[0];
  if (first?.kind !== "replyable") return new Map();
  const targets = new Map<string, ReplyableTarget>();
  for (const page of pages) {
    if (page.kind !== "replyable" || page.accessEpoch !== first.accessEpoch)
      return new Map();
    for (const target of page.targets)
      targets.set(target.sourceMessageId, target);
  }
  return targets;
}

/** A chat's replyable targets in a range, for one account and group, a page at a time. */
export function replyableQuery(
  client: ApiClient | null,
  scope: r<{ userId: string; groupId: string }>,
  range: r<ReplyableRange>,
) {
  return infiniteQueryOptions({
    queryKey: [
      "groups",
      scope.userId,
      "replyable",
      scope.groupId,
      range.chatKey,
      range.from,
      range.to,
    ] as const,
    queryFn: ({ pageParam, signal }) => {
      if (client === null) throw new Error("Replyable targets need an account");
      return readReplyablePage(client, scope.groupId, range, pageParam, signal);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ReplyablePage>) =>
      last.kind === "replyable" ? last.next : null,
  });
}
