import type { CanonicalChatRef } from "@common/contracts/source";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import {
  composeText,
  messageLanguage,
  pickIntent,
  TRAVEL_CITIES,
  type Language,
} from "./synthetic-text";

// One synthetic chat's events (synthetic-history.ts plans the chats and windows).

type Random = () => number;
type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;
export type Trip = {
  fromMs: number;
  toMs: number;
  offsetMinutes: number;
  city: string;
};
export const KINDS = {
  direct: { size: [2, 2], activeRate: 0.35, perDay: 10, weight: 1 },
  friends: { size: [3, 15], activeRate: 0.45, perDay: 18, weight: 1.5 },
  family: { size: [4, 12], activeRate: 0.6, perDay: 15, weight: 1.5 },
  work: { size: [5, 30], activeRate: 0.5, perDay: 22, weight: 2 },
  community: { size: [20, 50], activeRate: 0.7, perDay: 30, weight: 3 },
} as const;
type ChatKind = keyof typeof KINDS;
export type ChatSpec = {
  tenantId: string;
  chat: CanonicalChatRef;
  chatKey: string;
  kind: ChatKind;
  /** The owner's sender id in this chat. */
  self: string;
  participants: readonly { senderId: string; displayName: string }[];
  language: Language;
  /** Message events this chat holds. */
  messages: number;
  seed: number;
  /** The owner's trips abroad; home is UTC+8. */
  trips: readonly Trip[];
};

/** Histories end here (exclusive), so every run plans the same days. */
export const HISTORY_END_MS = Date.UTC(2026, 9, 1);
export const DAY_MS = 86_400_000;
// About three years of history, unless a chat is busier than its kind.
export const MAX_SPAN_DAYS = 1095;
const HOME_OFFSET_MINUTES = 8 * 60;
// WhatsApp-like rates: a few edits ("edited") and deletes ("delete for everyone"), some media.
const EDIT_RATE = 0.015;
const DELETE_MESSAGE_RATE = 0.008;
const DELETE_PART_RATE = 0.001;
const MEDIA_RATE = 0.07;
const REPLY_RATE = 0.1;
const RECENT_MESSAGES = 20;

/** mulberry32: a small, fast, seeded generator. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hex(random: Random, length: number): string {
  let out = "";
  while (out.length < length)
    out += Math.floor(random() * 0x1_0000_0000)
      .toString(16)
      .padStart(8, "0");
  return out.slice(0, length);
}

/** The owner's UTC offset and city at an instant. */
export function ownerZone(spec: r<Pick<ChatSpec, "trips">>, atMs: number) {
  const trip = spec.trips.find(
    (item) => atMs >= item.fromMs && atMs < item.toMs,
  );
  return trip === undefined
    ? { offsetMinutes: HOME_OFFSET_MINUTES, city: "", abroad: false }
    : { offsetMinutes: trip.offsetMinutes, city: trip.city, abroad: true };
}

function normal(random: Random): number {
  return (
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  );
}

/** Active local days, oldest first, with message counts summing to the chat's size. */
function activeDays(random: Random, spec: r<ChatSpec>) {
  const kind = KINDS[spec.kind];
  const perDay = Math.max(
    kind.perDay,
    spec.messages / (kind.activeRate * MAX_SPAN_DAYS),
  );
  const days: { dayMs: number; count: number }[] = [];
  let left = spec.messages;
  for (let back = 1; left > 0; back++) {
    const dayMs = HISTORY_END_MS - back * DAY_MS;
    const weekend = [0, 6].includes(new Date(dayMs).getUTCDay());
    const rate =
      spec.kind === "work" && weekend ? kind.activeRate / 5 : kind.activeRate;
    if (random() >= rate) continue;
    // Log-normal with the kind's mean: most days are quiet, a few are very busy.
    const count = Math.max(
      1,
      Math.round(perDay * Math.exp(0.8 * normal(random) - 0.32)),
    );
    days.push({ dayMs, count: Math.min(count, left) });
    left -= Math.min(count, left);
  }
  return days.reverse();
}

/** Local times of a day's messages: one to three bursts between 08:00 and 23:00. */
function dayTimes(random: Random, count: number): number[] {
  const bursts = Array.from(
    { length: 1 + Math.floor(random() * 3) },
    () => (8 + random() * 15) * 3_600_000,
  );
  const times = Array.from({ length: count }, () => {
    const start = bursts[Math.floor(random() * bursts.length)]!;
    return start - Math.log(1 - random()) * 600_000;
  }).sort((a, b) => a - b);
  for (let index = 1; index < times.length; index++)
    times[index] = Math.max(times[index]!, times[index - 1]! + 1000);
  return times.map((time) => Math.floor(time / 1000) * 1000);
}

type Pending = { after: number; event: SourceMessageEvent };
type Build = {
  spec: r<ChatSpec>;
  random: Random;
  /** Cumulative sender weights: the owner talks a little less than the chattiest members. */
  senders: readonly { senderId: string; upTo: number }[];
  events: SourceMessageEvent[];
  recent: MessageEvent[];
  pending: Pending[];
};

function senderWeights(spec: r<ChatSpec>) {
  let total = 0;
  const weights = spec.participants.map((participant, index) => {
    total += participant.senderId === spec.self ? 0.4 : 1 / (index + 1) ** 0.8;
    return { senderId: participant.senderId, upTo: total };
  });
  return weights.map((item) => ({ ...item, upTo: item.upTo / total }));
}

function pickSender(build: r<Build>): string {
  const roll = build.random();
  return (
    build.senders.find((item) => roll < item.upTo)?.senderId ?? build.spec.self
  );
}

function push(build: wr<Build>, event: r<SourceMessageEvent>): void {
  build.events.push({ ...event, sequence: build.events.length + 1 });
}

/** Media without bytes, as old WhatsApp media often is: a caption on some images and documents. */
function mediaText(random: Random, language: Language, localAt: r<Date>) {
  const roll = random();
  if (roll < 0.25)
    return composeText(random, language, "chatter", { localAt, city: "" });
  if (roll < 0.35) return `Document_${Math.floor(random() * 900) + 100}.pdf`;
  return "";
}

/** An edit fixes a number (a time, a date, an amount) or adds a correction mark. */
function edited(text: string): string {
  return /\d+/.test(text)
    ? text.replace(/\d+/, (value) => String(Number(value) + 1))
    : `${text} *`;
}

function schedule(build: wr<Build>, message: r<MessageEvent>): void {
  const { random, spec } = build;
  const roll = random();
  const after = Math.floor(random() * 4);
  const base = {
    sequence: 0,
    eventId: `ev-${hex(random, 20)}`,
    observedAt: null,
  };
  const { chat, messageId } = message.source;
  if (roll < EDIT_RATE && message.text !== "")
    build.pending.push({
      after,
      event: {
        ...base,
        kind: "edit",
        source: {
          chat,
          messageId,
          partId: "0",
          revisionId: `rev-${hex(random, 12)}`,
        },
        text: edited(message.text),
      },
    });
  else if (roll < EDIT_RATE + DELETE_MESSAGE_RATE)
    build.pending.push({
      after,
      event: { ...base, kind: "delete_message", source: { chat, messageId } },
    });
  else if (roll < EDIT_RATE + DELETE_MESSAGE_RATE + DELETE_PART_RATE)
    build.pending.push({
      after,
      event: {
        ...base,
        kind: "delete_part",
        source: { chat: spec.chat, messageId, partId: "0" },
      },
    });
}

/** Emits edits and deletes whose turn came; `all` empties the queue at the end of a day. */
function flush(build: wr<Build>, all: boolean): void {
  const keep: Pending[] = [];
  for (const item of build.pending) {
    if (all || item.after === 0) push(build, item.event);
    else keep.push({ ...item, after: item.after - 1 });
  }
  build.pending = keep;
}

function message(build: wr<Build>, atMs: number, wallMs: number): void {
  const { random, spec } = build;
  const zone = ownerZone(spec, atMs);
  const senderId = pickSender(build);
  const language = messageLanguage(random, spec.language);
  const localAt = new Date(wallMs);
  const media = random() < MEDIA_RATE;
  const travel = senderId === spec.self && zone.abroad && random() < 0.1;
  const city =
    zone.city || TRAVEL_CITIES[Math.floor(random() * TRAVEL_CITIES.length)]!;
  const text = media
    ? mediaText(random, language, localAt)
    : composeText(random, language, travel ? "travel" : pickIntent(random), {
        localAt,
        city,
      });
  const target =
    build.recent.length > 0 && random() < REPLY_RATE
      ? build.recent[Math.floor(random() * build.recent.length)]
      : undefined;
  const event: MessageEvent = {
    kind: "message",
    sequence: build.events.length + 1,
    eventId: `ev-${hex(random, 20)}`,
    observedAt: null,
    source: {
      chat: spec.chat,
      messageId: `3EB0${hex(random, 16).toUpperCase()}`,
      partId: "0",
    },
    senderId,
    sourceTimestamp: new Date(atMs).toISOString(),
    originalMessageAt: null,
    text,
    ...(target === undefined
      ? {}
      : {
          replyTo: {
            chat: spec.chat,
            messageId: target.source.messageId,
            partId: "0",
          },
        }),
    ...(media ? { mediaHandle: `media-${hex(random, 24)}` } : {}),
  };
  build.events.push(event);
  build.recent.push(event);
  if (build.recent.length > RECENT_MESSAGES) build.recent.shift();
  flush(build, false);
  schedule(build, event);
}

/** The chat's events in stream order, sequences from 1: the same spec always gives the same events. */
export function chatEvents(spec: r<ChatSpec>): SourceMessageEvent[] {
  const random = seededRandom(spec.seed);
  const build: Build = {
    spec,
    random,
    senders: senderWeights(spec),
    events: [],
    recent: [],
    pending: [],
  };
  for (const day of activeDays(random, spec)) {
    // The owner's zone at local noon sets the day's offset; trips start and end at midnight UTC.
    const offset = ownerZone(spec, day.dayMs + 4 * 3_600_000).offsetMinutes;
    for (const local of dayTimes(random, day.count))
      message(build, day.dayMs + local - offset * 60_000, day.dayMs + local);
    flush(build, true);
  }
  return build.events;
}
