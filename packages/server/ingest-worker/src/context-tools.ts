import type { JsonObject } from "@server/common/llm/tasks";
import { type } from "arktype";

/** The device's local scope for one window (the window_begin context scope). */
export type ContextScope = {
  readonly connectionId: string;
  readonly generation: string;
  readonly chat: {
    readonly network: "whatsapp" | "instagram" | "facebook_messenger";
    readonly accountId: string;
    readonly conversationId: string;
  };
};

const text = (description: string) => ({ type: "string", description });
const limit = {
  type: "integer",
  minimum: 1,
  maximum: 16,
  description: "Rows to return, 1 to 16.",
};
const continuation = {
  type: ["string", "null"],
  description:
    "The previous result's continuation to read the next page, or null for the first page.",
};
const source = {
  type: "object",
  properties: {
    messageId: text(
      "A message id: a window message's id (s1, s2, …) or one from a previous result.",
    ),
    partId: { type: ["string", "null"], description: "Part id, or null." },
    revisionId: {
      type: ["string", "null"],
      description: "Revision id, or null for the current revision.",
    },
  },
  required: ["messageId", "partId", "revisionId"],
  additionalProperties: false,
};

function tool(
  name: string,
  description: string,
  properties: r<Record<string, JsonObject>>,
) {
  return {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

/** The six device context tools (context-tools.md), all scoped to the window's chat. */
export const CONTEXT_TOOLS = [
  tool("context_ids", "Read specific messages of this chat by id.", {
    sources: { type: "array", items: source, minItems: 1, maxItems: 16 },
  }),
  tool("context_neighbors", "Read messages just before or after one message.", {
    anchor: source,
    direction: { type: "string", enum: ["before", "after"] },
    limit,
    continuation,
  }),
  tool(
    "context_offset",
    "Read messages a signed offset away from one message.",
    {
      anchor: source,
      offset: { type: "integer", minimum: -16, maximum: 16 },
      limit,
      continuation,
    },
  ),
  tool("context_date", "Read messages from one calendar date in a time zone.", {
    date: text("Calendar date, YYYY-MM-DD."),
    timeZone: text("IANA time zone, for example Asia/Kuala_Lumpur."),
    limit,
    continuation,
  }),
  tool("context_date_range", "Read messages between two UTC instants.", {
    fromInclusive: text("UTC instant, for example 2026-01-01T00:00:00Z."),
    toExclusive: text(
      "UTC instant after fromInclusive, at most 31 days later.",
    ),
    limit,
    continuation,
  }),
  tool("context_search", "Search this chat's messages for a literal term.", {
    term: text("Literal search term."),
    fromInclusive: {
      type: ["string", "null"],
      description: "UTC instant or null.",
    },
    toExclusive: {
      type: ["string", "null"],
      description: "UTC instant or null.",
    },
    limit,
    continuation,
  }),
] as const;

const Source = type({
  "+": "reject",
  messageId: "string",
  partId: "string | null",
  revisionId: "string | null",
});
const Paged = { limit: "number", continuation: "string | null" } as const;
const Arguments = {
  context_ids: type({ "+": "reject", sources: Source.array() }),
  context_neighbors: type({
    "+": "reject",
    anchor: Source,
    direction: "'before' | 'after'",
    ...Paged,
  }),
  context_offset: type({
    "+": "reject",
    anchor: Source,
    offset: "number",
    ...Paged,
  }),
  context_date: type({
    "+": "reject",
    date: "string",
    timeZone: "string",
    ...Paged,
  }),
  context_date_range: type({
    "+": "reject",
    fromInclusive: "string",
    toExclusive: "string",
    ...Paged,
  }),
  context_search: type({
    "+": "reject",
    term: "string",
    fromInclusive: "string | null",
    toExclusive: "string | null",
    ...Paged,
  }),
};
const Continuation = type({
  "+": "reject",
  throughSequence: "string",
  cursorSequence: "string",
}).or({ "+": "reject", throughSequence: "string", cursor: "object" });
type CursorKey = "cursorSequence" | "cursor";

function isTool(name: string): name is keyof typeof Arguments {
  return Object.hasOwn(Arguments, name);
}

/** The paging fields of a query: a first page, or the page a continuation names. */
function pageFields(value: string | null, cursorKey: CursorKey) {
  if (value === null) return { throughSequence: null, [cursorKey]: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const page = Continuation(parsed);
  return page instanceof type.errors ? undefined : page;
}

function anchorOf(scope: r<ContextScope>, anchor: r<typeof Source.infer>) {
  return {
    chat: scope.chat,
    messageId: anchor.messageId,
    ...(anchor.partId === null ? {} : { partId: anchor.partId }),
    ...(anchor.revisionId === null ? {} : { revisionId: anchor.revisionId }),
  };
}

function bounds(from: string | null, to: string | null) {
  return {
    ...(from === null ? {} : { fromInclusive: from }),
    ...(to === null ? {} : { toExclusive: to }),
  };
}

function kindFields(
  name: keyof typeof Arguments,
  scope: r<ContextScope>,
  args: unknown,
): Record<string, unknown> | undefined {
  const parsed = Arguments[name](args);
  if (parsed instanceof type.errors) return undefined;
  if ("sources" in parsed)
    return {
      kind: "ids",
      throughSequence: null,
      sources: parsed.sources.map((item) => anchorOf(scope, item)),
    };
  const sequencePaged = "direction" in parsed || "offset" in parsed;
  const page = pageFields(
    parsed.continuation,
    sequencePaged ? "cursorSequence" : "cursor",
  );
  if (page === undefined) return undefined;
  const common = { limit: parsed.limit, ...page };
  if ("direction" in parsed)
    return {
      kind: "local_neighbors",
      anchor: anchorOf(scope, parsed.anchor),
      direction: parsed.direction,
      ...common,
    };
  if ("offset" in parsed)
    return {
      kind: "local_offset",
      anchor: anchorOf(scope, parsed.anchor),
      offset: parsed.offset,
      ...common,
    };
  if ("date" in parsed)
    return {
      kind: "local_date",
      date: parsed.date,
      timeZone: parsed.timeZone,
      ...common,
    };
  if ("term" in parsed)
    return {
      kind: "local_search",
      term: parsed.term,
      matchVersion: "literal_utf8_v1",
      ...bounds(parsed.fromInclusive, parsed.toExclusive),
      ...common,
    };
  return {
    kind: "local_date_range",
    ...bounds(parsed.fromInclusive, parsed.toExclusive),
    ...common,
  };
}

/**
 * Turns a model tool call into a device query. The scope comes from the
 * window, never from the model, so a call cannot reach another chat. The
 * caller validates the result against the query schema; undefined means an
 * unknown tool or malformed arguments.
 */
export function contextQuery(
  scope: r<ContextScope>,
  name: string,
  args: unknown,
): Record<string, unknown> | undefined {
  if (!isTool(name)) return undefined;
  const fields = kindFields(name, scope, args);
  if (fields === undefined) return undefined;
  return {
    version: 1,
    connectionId: scope.connectionId,
    generation: scope.generation,
    accountId: scope.chat.accountId,
    chat: scope.chat,
    ...fields,
  };
}

/** The continuation a result offers the model for its next page, if any. */
export function nextContinuation(
  result: r<Record<string, unknown>>,
): string | null {
  if (result.status !== "ok" || typeof result.throughSequence !== "string")
    return null;
  if (typeof result.nextCursorSequence === "string")
    return JSON.stringify({
      throughSequence: result.throughSequence,
      cursorSequence: result.nextCursorSequence,
    });
  if (typeof result.nextCursor === "object" && result.nextCursor !== null)
    return JSON.stringify({
      throughSequence: result.throughSequence,
      cursor: result.nextCursor,
    });
  return null;
}
