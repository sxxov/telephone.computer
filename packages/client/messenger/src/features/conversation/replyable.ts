import type { ListReplyableResult } from "@common/contracts/http/groups";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { infiniteQueryOptions } from "@tanstack/react-query";
import { type } from "arktype";
import type { ApiClient } from "../../api/client";
import { CHAT_KEEP_MS } from "../../limits";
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
    // Kept as long as the chat's messages are, so a chat opened again has its groups' places on the push.
    gcTime: CHAT_KEEP_MS,
  });
}

/**
 * The replyable targets last read for each chat (the account, Space and chat in the key), the newest `max` chats: a
 * chat opened again draws its suggestion groups' places on the push while its range is read again (the range moves when
 * a message arrives, and the read is keyed by it), because a message once replyable stays so (C24) and a list that grew
 * only adds. Kept in the process; the read that follows replaces it, and an access change (the live pages list none)
 * replaces it with none.
 */
export function targetMemo(max: number, kept?: KeptTargets) {
  const known = new Map<string, ReadonlyMap<string, ReplyableTarget>>();
  return {
    remember(key: string, targets: ReadonlyMap<string, ReplyableTarget>): void {
      // The newest entries stay: a Map keeps its insertion order.
      known.delete(key);
      known.set(key, targets);
      for (const oldest of known.keys()) {
        if (known.size <= max) break;
        known.delete(oldest);
      }
      kept?.write(key, JSON.stringify([...targets.values()]));
    },
    recall(key: string): ReadonlyMap<string, ReplyableTarget> | undefined {
      const live = known.get(key);
      if (live !== undefined || kept === undefined) return live;
      // A cold start has none in the process: the phone's last-known copy of the chat's targets stands in until the read answers (X1).
      const found = keptTargets(kept.read(key));
      if (found !== undefined) known.set(key, found);
      return found;
    },
  };
}

/** Where the last read targets are kept between runs (`LastKnownStore.targets`): by chat, as JSON of the targets' ids. */
export type KeptTargets = {
  read(key: string): string | null;
  write(key: string, json: string): void;
};

const KeptList = type("string.json.parse").pipe(
  type({
    sourceMessageId: "string",
    targetKey: "string",
    sentAt: "string",
  }).array(),
);

/** The targets a kept copy holds, by source message id; undefined when none was kept or it does not read. */
function keptTargets(
  json: string | null,
): ReadonlyMap<string, ReplyableTarget> | undefined {
  if (json === null) return undefined;
  const list = KeptList(json);
  if (list instanceof type.errors) return undefined;
  return new Map(list.map((target) => [target.sourceMessageId, target]));
}
