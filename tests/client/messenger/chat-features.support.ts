import type { ReadChatFeaturesResponse } from "@common/contracts/native/chat-features";
import type { GroupMember } from "@common/contracts/native/members";
import type { ReactionCount } from "@common/contracts/native/message-actions";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { FakeDevice } from "./read-model.support";

/** What a chat that reports nothing says of its features. */
export const NO_FEATURES: ReadChatFeaturesResponse = {
  description: null,
  disappearing: null,
  encryption: null,
  permissions: null,
  invite: false,
  leave: false,
  report: false,
  reactions: null,
  deleteForMe: false,
  star: false,
  messageInfo: false,
};

/** Which messages sit on each shelf of a chat's gallery. */
const SHELVES = {
  media: (event: r<TimelineEvent>) =>
    event.mediaKind === "image" || event.mediaKind === "video",
  docs: (event: r<TimelineEvent>) => event.mediaKind === "file",
  links: (event: r<TimelineEvent>) => /https?:\/\//u.test(event.text),
} as const;

/** What the runtime reports for chats, as a test sets it. */
export type ChatFeatureReads = {
  /** By `network:accountId:conversationId`; a chat not listed reports nothing. */
  readonly features: Map<string, ReadChatFeaturesResponse>;
  /** A group's members as the runtime lists them (admins first), by chat key. */
  readonly members: Map<string, readonly GroupMember[]>;
  /** A message's reactions, by `chatKey:messageId`. */
  readonly reactions: Map<string, readonly ReactionCount[]>;
  /** How the next invite link, leave or reaction ends; the default is done. */
  readonly outcomes: Map<string, "done" | "unavailable" | "refused">;
};

function page(fake: r<FakeDevice>, request: r<Record<string, unknown>>) {
  const events = fake.timelines.get(String(request.chatKey)) ?? [];
  const shelf = SHELVES[String(request.tab) as keyof typeof SHELVES];
  const before =
    request.beforeSeq === undefined ? null : BigInt(String(request.beforeSeq));
  const older = events.filter(
    (event: r<TimelineEvent>) =>
      shelf(event) && (before === null || BigInt(event.sequence) < before),
  );
  const items = older
    .slice(0, Number(request.limit))
    .map((event: r<TimelineEvent>) => ({
      event,
      links:
        request.tab === "links"
          ? (event.text.match(/https?:\/\/\S+/gu) ?? [])
          : [],
    }));
  const last = items.at(-1);
  return {
    counts: {
      media: events.filter(SHELVES.media).length,
      links: events.filter(SHELVES.links).length,
      docs: events.filter(SHELVES.docs).length,
    },
    items,
    nextBeforeSeq:
      older.length > items.length && last !== undefined
        ? last.event.sequence
        : null,
  };
}

/**
 * Has a fake device answer the chat-feature reads as the runtime does: the
 * features a test sets, a group's members paged by offset, and a chat's
 * gallery from its timeline, newest first.
 */
export function withChatFeatures(fake: wr<FakeDevice>): ChatFeatureReads {
  const reads: ChatFeatureReads = {
    features: new Map(),
    members: new Map(),
    reactions: new Map(),
    outcomes: new Map(),
  };
  fake.extensions.push((method, network, request) => {
    switch (method) {
      case "readChatFeatures":
        return (
          reads.features.get(
            `${network}:${String(request.accountId)}:${String(request.conversationId)}`,
          ) ?? NO_FEATURES
        );
      case "readInviteLink": {
        const outcome = reads.outcomes.get(method) ?? "done";
        return {
          outcome,
          url: outcome === "done" ? "https://chat.whatsapp.com/Invite" : null,
        };
      }
      case "leaveChat":
      case "reactToMessage":
        return { outcome: reads.outcomes.get(method) ?? "done" };
      case "readReactions":
        return {
          messages: (request.messageIds as readonly string[]).flatMap(
            (messageId: string) => {
              const reactions = reads.reactions.get(
                `${String(request.chatKey)}:${messageId}`,
              );
              return reactions === undefined ? [] : [{ messageId, reactions }];
            },
          ),
        };
      case "readMembers": {
        const all = reads.members.get(String(request.chatKey)) ?? [];
        const after = Number(request.after ?? 0);
        const members = all.slice(after, after + Number(request.limit));
        const next = after + members.length;
        return {
          total: all.length,
          members,
          next: next < all.length ? next : null,
        };
      }
      case "readGallery":
        return page(fake, request);
      default:
        return undefined;
    }
  });
  return reads;
}
