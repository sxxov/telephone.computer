import { MAX_HISTORY_RUN_WINDOWS } from "@common/contracts/limits";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import type { CanonicalChatRef } from "@common/contracts/source";
import {
  WINDOW_DIGEST_DOMAIN,
  type SourceMessageEvent,
} from "@common/contracts/ws/job-stream";
import { digest } from "@server/common/platform/digest";
import {
  DAY_MS,
  HISTORY_END_MS,
  KINDS,
  MAX_SPAN_DAYS,
  ownerZone,
  seededRandom,
  type ChatSpec,
  type Trip,
} from "./synthetic-events";
import { DISPLAY_NAMES, TRAVEL_CITIES, type Language } from "./synthetic-text";

// Deterministic, seeded, WhatsApp-shaped chat histories for load tests (P2-09):
// direct chats and groups of 2 to 50 participants, English, Chinese, Malay and
// code-switched text, bursts of activity on some days, replies, edits,
// deletes, media without bytes (unavailable old media) and the owner's trips
// abroad, which move the local day boundaries the window planner splits on.
// The same input always gives the same chats, events, ids and window digests.

export { chatEvents, type ChatSpec } from "./synthetic-events";

type Random = () => number;
type ChatKind = ChatSpec["kind"];

export type SyntheticHistoryInput = {
  seed: number;
  tenants: number;
  chatsPerTenant: number;
  /** Message events across every chat; edits and deletes come on top. */
  messages: number;
};
export type WindowBudget = { maxEvents: number; maxTokens: number };
export type SyntheticWindow = {
  fromSeq: number;
  throughSeq: number;
  messageCount: number;
  digest: string;
  /** The window's events are `events.slice(start, end)` of its chat. */
  start: number;
  end: number;
};

/** A local day, split past 400 events or about 8,000 tokens (M3 plans by day and token estimate). */
export const DEFAULT_WINDOW_BUDGET: WindowBudget = {
  maxEvents: 400,
  maxTokens: 8000,
};
const KIND_MIX: readonly ChatKind[] = [
  "direct",
  "direct",
  "direct",
  "direct",
  "direct",
  "friends",
  "family",
  "work",
  "community",
  "friends",
];
const LANGUAGE_MIX: readonly Language[] = [
  "en",
  "en",
  "en",
  "zh",
  "zh",
  "ms",
  "ms",
  "mixed",
  "mixed",
  "mixed",
];
const TRIP_OFFSETS: Readonly<Record<string, number>> = {
  London: 60,
  Tokyo: 540,
  Melbourne: 600,
  "Los Angeles": -420,
  Taipei: 480,
};

function seedOf(...parts: readonly (string | number)[]): number {
  return Number.parseInt(digest("synthetic_history.v1", parts).slice(0, 8), 16);
}

/** A WhatsApp-shaped user id under the unassigned +999 calling code, so it is nobody's number. */
function jid(random: Random): string {
  return `999${String(Math.floor(random() * 1e9)).padStart(9, "0")}@s.whatsapp.net`;
}

export function chatKeyOf(chat: r<CanonicalChatRef>): string {
  return digest(CHAT_KEY_DOMAIN, [
    chat.network,
    chat.accountId,
    chat.realmId ?? null,
    chat.conversationId,
  ]);
}

/** Two or three trips a year of history, one to three weeks abroad each, starting at midnight UTC. */
function trips(random: Random): Trip[] {
  const found: Trip[] = [];
  let at = HISTORY_END_MS - MAX_SPAN_DAYS * DAY_MS;
  while (at < HISTORY_END_MS) {
    at += Math.floor(90 + random() * 150) * DAY_MS;
    const city = TRAVEL_CITIES[Math.floor(random() * TRAVEL_CITIES.length)]!;
    const toMs = at + (7 + Math.floor(random() * 14)) * DAY_MS;
    if (toMs < HISTORY_END_MS)
      found.push({
        fromMs: at,
        toMs,
        offsetMinutes: TRIP_OFFSETS[city]!,
        city,
      });
    at = toMs;
  }
  return found;
}

/** How many of `total` each weight gets, exactly `total` in all. */
function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  const counts = weights.map((weight) => Math.floor((total * weight) / sum));
  let left = total - counts.reduce((acc, count) => acc + count, 0);
  for (let index = 0; left > 0; index = (index + 1) % counts.length) {
    counts[index]! += 1;
    left -= 1;
  }
  return counts;
}

function participants(random: Random, kind: ChatKind, self: string) {
  const [low, high] = KINDS[kind].size;
  const size = low + Math.floor(random() * (high - low + 1));
  const others = Array.from({ length: size - 1 }, (_, index) => ({
    senderId: jid(random),
    displayName: `${DISPLAY_NAMES[(index + Math.floor(random() * 5)) % DISPLAY_NAMES.length]!} ${index + 1}`,
  }));
  return [{ senderId: self, displayName: "Me" }, ...others];
}

function tenantChats(
  input: r<SyntheticHistoryInput>,
  tenant: number,
  messages: number,
): ChatSpec[] {
  const random = seededRandom(seedOf(input.seed, "tenant", tenant));
  const self = jid(random);
  const ownerTrips = trips(random);
  const kinds = Array.from(
    { length: input.chatsPerTenant },
    (_, index) => KIND_MIX[(index + tenant) % KIND_MIX.length]!,
  );
  // Chat sizes follow a long tail: a few busy chats hold most messages.
  const sizes = allocate(
    messages,
    kinds.map((kind, index) => KINDS[kind].weight / (index + 1) ** 0.9),
  );
  return kinds.flatMap((kind, index) => {
    const members = participants(random, kind, self);
    const conversationId =
      kind === "direct"
        ? members[1]!.senderId
        : `120363${String(Math.floor(random() * 1e12)).padStart(12, "0")}@g.us`;
    const chat = {
      network: "whatsapp" as const,
      accountId: self,
      conversationId,
    };
    const language = LANGUAGE_MIX[Math.floor(random() * LANGUAGE_MIX.length)]!;
    if (sizes[index] === 0) return [];
    return [
      {
        tenantId: `tenant-${tenant}`,
        chat,
        chatKey: chatKeyOf(chat),
        kind,
        self,
        participants: members,
        language,
        messages: sizes[index]!,
        seed: seedOf(input.seed, "chat", tenant, index),
        trips: ownerTrips,
      },
    ];
  });
}

/** Every tenant's chats, with `input.messages` message events among them. */
export function syntheticChats(input: r<SyntheticHistoryInput>): ChatSpec[] {
  const random = seededRandom(seedOf(input.seed, "tenants"));
  const weights = Array.from({ length: input.tenants }, () => 0.5 + random());
  return allocate(input.messages, weights).flatMap((messages, tenant) =>
    tenantChats(input, tenant, messages),
  );
}

/** A rough token estimate for the planner: about three UTF-8 bytes a token, plus framing. */
function tokens(event: r<SourceMessageEvent>): number {
  return event.kind === "message"
    ? Math.ceil(Buffer.byteLength(event.text) / 3) + 12
    : 8;
}

/**
 * Windows as the device plans history: one per local day in the owner's
 * zone at the time, split past the budget; edits and deletes stay in the
 * window of the message before them.
 */
export function planWindows(
  spec: r<ChatSpec>,
  events: readonly r<SourceMessageEvent>[],
  budget: r<WindowBudget> = DEFAULT_WINDOW_BUDGET,
): SyntheticWindow[] {
  const windows: SyntheticWindow[] = [];
  let start = 0;
  let day = "";
  let used = 0;
  const close = (end: number) => {
    if (end === start) return;
    const slice = events.slice(start, end);
    windows.push({
      fromSeq: slice[0]!.sequence,
      throughSeq: slice.at(-1)!.sequence,
      messageCount: slice.length,
      digest: digest(WINDOW_DIGEST_DOMAIN, slice),
      start,
      end,
    });
    start = end;
    used = 0;
  };
  for (const [index, event] of events.entries()) {
    if (event.kind === "message") {
      const at = Date.parse(event.sourceTimestamp);
      const local = new Date(at + ownerZone(spec, at).offsetMinutes * 60_000)
        .toISOString()
        .slice(0, 10);
      if (
        local !== day ||
        index - start >= budget.maxEvents ||
        used + tokens(event) > budget.maxTokens
      )
        close(index);
      day = local;
    }
    used += tokens(event);
  }
  close(events.length);
  return windows;
}

/** A chat's windows as history runs the API admits: at most MAX_HISTORY_RUN_WINDOWS each, oldest first. */
export function historyRuns(
  windows: readonly r<SyntheticWindow>[],
): r<SyntheticWindow>[][] {
  const runs: r<SyntheticWindow>[][] = [];
  for (let at = 0; at < windows.length; at += MAX_HISTORY_RUN_WINDOWS)
    runs.push(windows.slice(at, at + MAX_HISTORY_RUN_WINDOWS));
  return runs;
}

/** Counts that show what a history holds: kinds of events, media, replies and languages. */
export function eventCounts(events: readonly r<SourceMessageEvent>[]) {
  const counts = {
    messages: 0,
    edits: 0,
    deletes: 0,
    media: 0,
    replies: 0,
    chinese: 0,
  };
  for (const event of events) {
    if (event.kind === "edit") counts.edits += 1;
    else if (event.kind !== "message") counts.deletes += 1;
    else {
      counts.messages += 1;
      if (event.mediaHandle !== undefined) counts.media += 1;
      if (event.replyTo !== undefined) counts.replies += 1;
      if (/\p{Script=Han}/u.test(event.text)) counts.chinese += 1;
    }
  }
  return counts;
}
