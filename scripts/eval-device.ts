import {
  localContextTimeOrder,
  LocalOwnerContextResult,
  type LocalOwnerContextQuery,
} from "@common/contracts/context";
import { type } from "arktype";

// The requesting device of an eval case whose call offers the context tools (C32). It answers
// each context query from the case's chat, deterministically, with the device store's shapes and
// paging rules (localmatrix/context.go): neighbours nearest first with a cursor, offsets that skip,
// literal case-sensitive search in sequence order (or source-time order within a range), and
// calendar dates and UTC ranges in source-time order. As on the device, a row carries a message's
// text and time, never its sender.

/** One message of the device's chat, oldest first; its sequence is its position from 1. */
export type DeviceMessage = { messageId: string; time: string; text: string };
type Query = LocalOwnerContextQuery;
type Kind<K extends Query["kind"]> = Extract<Query, { kind: K }>;
type Paged = Kind<"local_neighbors"> | Kind<"local_offset">;
type Timed = Kind<"local_date"> | Kind<"local_date_range">;
type Span = { from: string; to: string };
type After = { sourceTimeOrder: string; sequence: string };
type Chat = {
  messages: readonly r<DeviceMessage>[];
  /** Each message's source-time order key. */
  orders: readonly string[];
  /** Positions in source-time order, ties by sequence. */
  byTime: readonly number[];
  through: string;
};

// The device scans at most this many search candidates per page.
const MAX_SCANNED = 256;

/** A UTC instant as the context contract writes one: no trailing zero digits. */
function contextInstant(ms: number): string {
  return new Date(ms).toISOString().replace(/\.?0+Z$/u, "Z");
}

/** A zone's offset from UTC at an instant: UTC, a fixed offset, or an IANA zone. */
function zoneOffsetMs(zone: string, utcMs: number): number {
  if (zone === "UTC") return 0;
  const fixed = /^([+-])(\d{2}):(\d{2})$/u.exec(zone);
  if (fixed !== null)
    return (
      (fixed[1] === "-" ? -1 : 1) *
      (Number(fixed[2]) * 60 + Number(fixed[3])) *
      60_000
    );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const part = (name: string) =>
    Number(parts.find((item) => item.type === name)?.value);
  const local = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return local - Math.floor(utcMs / 1000) * 1000;
}

/** The time order of local midnight starting `date` in `zone`. */
function localMidnight(date: string, zone: string): string {
  const naive = Date.parse(`${date}T00:00:00Z`);
  const first = naive - zoneOffsetMs(zone, naive);
  return localContextTimeOrder(
    contextInstant(naive - zoneOffsetMs(zone, first)),
  );
}

function dateSpan(date: string, zone: string): Span {
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000);
  return {
    from: localMidnight(date, zone),
    to: localMidnight(next.toISOString().slice(0, 10), zone),
  };
}

const sequence = (index: number) => String(index + 1);

function indexOf(
  chat: r<Chat>,
  source: r<{ messageId: string; partId?: string }>,
): number {
  if (source.partId !== undefined && source.partId !== "0") return -1;
  return chat.messages.findIndex(
    (item: r<DeviceMessage>) => item.messageId === source.messageId,
  );
}

function echo(query: r<Query>) {
  return {
    version: query.version,
    connectionId: query.connectionId,
    generation: query.generation,
    accountId: query.accountId,
    chat: query.chat,
    requestedThroughSequence: query.throughSequence,
  };
}

function row(chat: r<Chat>, query: r<Query>, index: number) {
  const message = chat.messages[index]!;
  return {
    status: "found",
    rowKind: "event",
    sequence: sequence(index),
    source: { chat: query.chat, messageId: message.messageId, partId: "0" },
    eventSourceTime: message.time,
    observedAt: null,
    originalMessageAt: null,
    text: message.text,
    mediaPresent: false,
    replyTo: null,
  };
}

function timedRow(chat: r<Chat>, query: r<Query>, index: number) {
  return { ...row(chat, query, index), sourceTimeOrder: chat.orders[index] };
}

/** Positions in source-time order within `span`, after the cursor's row when given. */
function timeCandidates(
  chat: r<Chat>,
  span: r<Span>,
  after: r<After> | null,
): number[] {
  return chat.byTime.filter((index: number) => {
    const order = chat.orders[index]!;
    if (order < span.from || order >= span.to) return false;
    return (
      after === null ||
      order > after.sourceTimeOrder ||
      (order === after.sourceTimeOrder && index + 1 > Number(after.sequence))
    );
  });
}

function ids(chat: r<Chat>, query: r<Kind<"ids">>) {
  return {
    ...echo(query),
    kind: query.kind,
    status: "ok",
    throughSequence: chat.through,
    coverage: "local_partial",
    items: query.sources.map((requested) => {
      const index = indexOf(chat, requested);
      return index < 0
        ? { requested, status: "missing" }
        : { requested, status: "found", row: row(chat, query, index) };
    }),
  };
}

function pageEcho(query: r<Paged>) {
  return query.kind === "local_neighbors"
    ? {
        ...echo(query),
        kind: query.kind,
        anchor: query.anchor,
        direction: query.direction,
      }
    : {
        ...echo(query),
        kind: query.kind,
        anchor: query.anchor,
        offset: query.offset,
        limit: query.limit,
      };
}

/** The positions a neighbour or offset page reads, nearest first, or why there are none. */
function pageCandidates(chat: r<Chat>, query: r<Paged>): number[] | string {
  const at = indexOf(chat, query.anchor);
  if (at < 0) return "anchor_missing";
  const before =
    query.kind === "local_neighbors"
      ? query.direction === "before"
      : query.offset < 0;
  const cursor =
    query.cursorSequence === null ? at : Number(query.cursorSequence) - 1;
  if (before ? cursor > at : cursor < at) return "changed";
  const candidates = before
    ? Array.from({ length: cursor }, (_, index) => cursor - 1 - index)
    : Array.from(
        { length: chat.messages.length - cursor - 1 },
        (_, index) => cursor + 1 + index,
      );
  // A first offset page skips |offset| - 1 messages past the anchor.
  const skip =
    query.kind === "local_offset" && query.cursorSequence === null
      ? Math.abs(query.offset) - 1
      : 0;
  if (skip > 0 && candidates.length <= skip) return "offset_unavailable";
  return candidates.slice(skip);
}

function page(chat: r<Chat>, query: r<Paged>) {
  const candidates = pageCandidates(chat, query);
  if (typeof candidates === "string")
    return { ...pageEcho(query), status: candidates, throughSequence: null };
  const rows = candidates.slice(0, query.limit);
  return {
    ...pageEcho(query),
    status: "ok",
    throughSequence: chat.through,
    coverage: "local_partial",
    ...(query.kind === "local_offset"
      ? { requestedCursorSequence: query.cursorSequence }
      : {}),
    rows: rows.map((index: number) => row(chat, query, index)),
    nextCursorSequence:
      candidates.length > query.limit ? sequence(rows.at(-1)!) : null,
  };
}

function searchSpan(query: r<Kind<"local_search">>): Span | undefined {
  return query.fromInclusive === undefined || query.toExclusive === undefined
    ? undefined
    : {
        from: localContextTimeOrder(query.fromInclusive),
        to: localContextTimeOrder(query.toExclusive),
      };
}

function searchCandidates(
  chat: r<Chat>,
  query: r<Kind<"local_search">>,
  span: r<Span> | undefined,
): number[] {
  const cursor = query.cursor;
  if (span !== undefined)
    return timeCandidates(
      chat,
      span,
      cursor === null
        ? null
        : {
            sourceTimeOrder: cursor.lastSourceTimeOrder ?? "",
            sequence: cursor.lastSequence,
          },
    );
  return chat.messages
    .map((_, index: number) => index)
    .filter(
      (index: number) =>
        cursor === null || index + 1 > Number(cursor.lastSequence),
    );
}

function search(chat: r<Chat>, query: r<Kind<"local_search">>) {
  const span = searchSpan(query);
  const candidates = searchCandidates(chat, query, span);
  const hits: number[] = [];
  let scanned = 0;
  for (const index of candidates) {
    if (hits.length >= query.limit || scanned >= MAX_SCANNED) break;
    scanned += 1;
    if (chat.messages[index]!.text.includes(query.term)) hits.push(index);
  }
  const last = candidates[scanned - 1];
  const complete = scanned === candidates.length || last === undefined;
  return {
    ...echo(query),
    kind: query.kind,
    status: "ok",
    throughSequence: chat.through,
    coverage: "local_partial",
    term: query.term,
    matchVersion: query.matchVersion,
    limit: query.limit,
    requestedCursor: query.cursor,
    scannedCandidateCount: scanned,
    scanComplete: complete,
    nextCursor: complete
      ? null
      : {
          chat: query.chat,
          term: query.term,
          matchVersion: query.matchVersion,
          fromInclusive: span?.from ?? null,
          toExclusive: span?.to ?? null,
          throughSequence: chat.through,
          order: span === undefined ? "sequence" : "source_time_sequence",
          lastSequence: sequence(last),
          lastSourceTimeOrder: span === undefined ? null : chat.orders[last],
        },
    ...(span === undefined
      ? { hits: hits.map((index: number) => row(chat, query, index)) }
      : {
          fromInclusive: query.fromInclusive,
          toExclusive: query.toExclusive,
          hits: hits.map((index: number) => timedRow(chat, query, index)),
        }),
  };
}

/** A calendar date's or a UTC range's messages in source-time order. */
function timed(chat: r<Chat>, query: r<Timed>) {
  const span =
    query.kind === "local_date"
      ? dateSpan(query.date, query.timeZone)
      : {
          from: localContextTimeOrder(query.fromInclusive),
          to: localContextTimeOrder(query.toExclusive),
        };
  const candidates = timeCandidates(chat, span, query.cursor);
  const rows = candidates.slice(0, query.limit);
  const last = rows.at(-1);
  const scope =
    query.kind === "local_date"
      ? { date: query.date, timeZone: query.timeZone }
      : {};
  return {
    ...echo(query),
    kind: query.kind,
    ...scope,
    limit: query.limit,
    status: "ok",
    throughSequence: chat.through,
    coverage: "local_partial",
    ...(query.kind === "local_date"
      ? { fromInclusive: span.from, toExclusive: span.to }
      : {
          fromInclusive: query.fromInclusive,
          toExclusive: query.toExclusive,
        }),
    requestedCursor: query.cursor,
    rows: rows.map((index: number) => timedRow(chat, query, index)),
    nextCursor:
      candidates.length > query.limit && last !== undefined
        ? {
            sourceTimeOrder: chat.orders[last],
            sequence: sequence(last),
            fromInclusive: span.from,
            toExclusive: span.to,
            ...scope,
          }
        : null,
  };
}

function answerOf(chat: r<Chat>, query: r<Query>) {
  switch (query.kind) {
    case "ids":
      return ids(chat, query);
    case "local_search":
      return search(chat, query);
    case "local_date":
    case "local_date_range":
      return timed(chat, query);
    case "local_neighbors":
    case "local_offset":
      return page(chat, query);
  }
}

/** A device holding `messages` (oldest first) that answers context queries over them. */
export function createEvalDevice(messages: readonly r<DeviceMessage>[]) {
  const orders = messages.map((message: r<DeviceMessage>) =>
    localContextTimeOrder(contextInstant(Date.parse(message.time))),
  );
  const chat: Chat = {
    messages,
    orders,
    byTime: messages
      .map((_, index: number) => index)
      .sort(
        (left: number, right: number) =>
          orders[left]!.localeCompare(orders[right]!) || left - right,
      ),
    through: String(messages.length),
  };
  return {
    /** The device's answer to one context query, checked against the contract. */
    answer(query: r<Query>): LocalOwnerContextResult {
      const checked = LocalOwnerContextResult(answerOf(chat, query));
      if (checked instanceof type.errors)
        throw new Error(`Invalid eval device answer: ${checked.summary}`);
      return checked;
    },
  };
}
