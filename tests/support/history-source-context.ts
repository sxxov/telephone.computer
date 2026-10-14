import {
  LocalOwnerContextResult,
  type LocalOwnerContextQuery,
} from "@common/contracts/context";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { type } from "arktype";

// The fake source's answers to a worker's context calls (P2-09): message ids
// and neighbours come from the chat's synthetic history; offsets, dates and
// searches answer that the device's index cannot serve them, as a device
// that is still indexing would.

type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;
type Query = LocalOwnerContextQuery;
type Neighbors = Extract<Query, { kind: "local_neighbors" }>;
type Ids = Extract<Query, { kind: "ids" }>;
// One page of neighbours at most, as the contract allows.
const PAGE = 16;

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

function found(event: r<MessageEvent>) {
  return {
    status: "found" as const,
    rowKind: "event" as const,
    sequence: String(event.sequence),
    source: {
      chat: event.source.chat,
      messageId: event.source.messageId,
      partId: event.source.partId ?? "0",
    },
    eventSourceTime: event.sourceTimestamp,
    observedAt: null,
    originalMessageAt: null,
    text: event.text,
    mediaPresent: event.mediaHandle !== undefined,
    replyTo: event.replyTo ?? null,
  };
}

function messages(events: readonly r<SourceMessageEvent>[]) {
  return events.filter(
    (event): event is r<MessageEvent> => event.kind === "message",
  );
}

function neighbors(
  query: r<Neighbors>,
  events: readonly r<SourceMessageEvent>[],
) {
  const all = messages(events);
  const at = all.findIndex(
    (event) => event.source.messageId === query.anchor.messageId,
  );
  const base = {
    ...echo(query),
    anchor: query.anchor,
    direction: query.direction,
    kind: "local_neighbors" as const,
  };
  if (at < 0)
    return {
      ...base,
      status: "anchor_missing" as const,
      throughSequence: null,
    };
  const limit = Math.min(query.limit, PAGE);
  const rows =
    query.direction === "before"
      ? all.slice(Math.max(0, at - limit), at)
      : all.slice(at + 1, at + 1 + limit);
  return {
    ...base,
    status: "ok" as const,
    throughSequence: String(events.at(-1)?.sequence ?? 0),
    coverage: "local_partial" as const,
    rows: rows.map(found),
    nextCursorSequence: null,
  };
}

function ids(query: r<Ids>, events: readonly r<SourceMessageEvent>[]) {
  const all = messages(events);
  return {
    ...echo(query),
    kind: "ids" as const,
    status: "ok" as const,
    throughSequence: String(events.at(-1)?.sequence ?? 0),
    coverage: "local_partial" as const,
    items: query.sources.map((requested) => {
      const event = all.find(
        (item) => item.source.messageId === requested.messageId,
      );
      return event === undefined
        ? { requested, status: "missing" as const }
        : { requested, status: "found" as const, row: found(event) };
    }),
  };
}

/** What the device has not indexed: each kind's own refusal. */
function unserved(query: r<Query>) {
  const base = { ...echo(query), throughSequence: null };
  switch (query.kind) {
    case "local_offset":
      return {
        ...base,
        kind: query.kind,
        anchor: query.anchor,
        offset: query.offset,
        limit: query.limit,
        status: "offset_unavailable",
      };
    case "local_date":
      return {
        ...base,
        kind: query.kind,
        date: query.date,
        timeZone: query.timeZone,
        limit: query.limit,
        status: "index_incomplete",
      };
    case "local_date_range":
      return {
        ...base,
        kind: query.kind,
        fromInclusive: query.fromInclusive,
        toExclusive: query.toExclusive,
        limit: query.limit,
        status: "index_incomplete",
      };
    case "local_search":
      return { ...base, kind: query.kind, status: "index_incomplete" };
    case "ids":
    case "local_neighbors":
      return { ...base, kind: query.kind, status: "budget_exceeded" };
  }
}

/** The device's answer to one context call over the chat's events. */
export function contextAnswer(
  query: r<Query>,
  events: readonly r<SourceMessageEvent>[],
): LocalOwnerContextResult {
  const answer =
    query.kind === "local_neighbors"
      ? neighbors(query, events)
      : query.kind === "ids"
        ? ids(query, events)
        : unserved(query);
  const checked = LocalOwnerContextResult(answer);
  if (checked instanceof type.errors)
    throw new Error(`Invalid context answer: ${checked.summary}`);
  return checked;
}
