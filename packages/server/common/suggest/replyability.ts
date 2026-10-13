import { CanonicalUtcInstant } from "@common/contracts/memory";
import type { ReplyabilityOutput } from "@server/common/llm/replyability";
import {
  cutText,
  jsonBytes,
  type ExtractionWindow,
} from "@server/common/memory/extract";
import { type } from "arktype";

// Batched replyability (P2-06, C47, AP-18): a window's incoming messages are classified
// together, with the window's other messages as context. The input names messages and
// senders by short refs (s1, p1) as extraction does. The answer names targets by ref; only
// refs the call listed as targets are kept, so a foreign or repeated id is dropped and
// counted, and a target the answer leaves out stays unflagged and counted.

const Ref = type(/^[a-z][1-9][0-9]{0,6}$/);
const Participant = type({
  "+": "reject",
  id: Ref,
  /** The sender's display name as the device knows it; empty when unknown. */
  name: type("string").atMostLength(256),
  /** Whether the sender is the chat's owner. */
  self: "boolean",
});
const Message = type({
  "+": "reject",
  id: Ref,
  sentAt: CanonicalUtcInstant,
  sender: Ref,
  text: "string > 0",
  /** The earlier window message this one replies to. */
  "replyTo?": Ref,
  /** The text was cut to the request bound. */
  "truncated?": "true",
});

/** Each target is an incoming message of the call, listed once. */
function targetsIncoming(
  input: r<{
    participants: readonly { id: string; self: boolean }[];
    messages: readonly { id: string; sender: string }[];
    targets: readonly string[];
  }>,
): boolean {
  const owner = new Set(
    input.participants.flatMap((item) => (item.self ? [item.id] : [])),
  );
  const incoming = new Set(
    input.messages.flatMap((item) => (owner.has(item.sender) ? [] : [item.id])),
  );
  return (
    new Set(input.messages.map((item) => item.id)).size ===
      input.messages.length &&
    new Set(input.targets).size === input.targets.length &&
    input.targets.every((id) => incoming.has(id))
  );
}

/** The `classify_replyability` input: the call's messages and the incoming ones to classify. */
export const ClassifyReplyabilityInput = type({
  "+": "reject",
  participants: Participant.array(),
  messages: Message.array().atLeastLength(1),
  /** The incoming messages to classify; the other messages are context. */
  targets: Ref.array().atLeastLength(1),
}).narrow(targetsIncoming);
export type ClassifyReplyabilityInput = typeof ClassifyReplyabilityInput.infer;

/** The caller's bounds (target §12: libraries take limits as parameters). */
export type ReplyabilityLimits = {
  /** Targets one call classifies; a window with more incoming messages takes several calls. */
  maxTargets: number;
  /** Request bytes of the messages and senders one call carries. */
  segmentBytes: number;
  /** Request bytes of one message's text; a longer text is cut and marked `truncated`. */
  messageTextBytes: number;
  /** Earlier messages a later call of the window repeats, as context, before its own. */
  contextMessages: number;
};
export type ReplyabilityCall = {
  input: ClassifyReplyabilityInput;
  /** The call's targets: ref to source message id. */
  targets: ReadonlyMap<string, string>;
};
export type ReplyabilityPlan = {
  /** Usually one call per window; none when no incoming message has text. */
  calls: ReplyabilityCall[];
  /** Incoming messages without text to judge (media without a caption). */
  withoutText: number;
};

type MessageEntry = ClassifyReplyabilityInput["messages"][number];
type ParticipantEntry = ClassifyReplyabilityInput["participants"][number];
type Entry = {
  message: MessageEntry;
  participant: ParticipantEntry;
  sourceMessageId: string;
  incoming: boolean;
};
/** One call's messages: the window's own from `first`, after `context` repeated ones. */
type Span = { context: number; first: number; end: number };

/**
 * The window's messages with text under refs, in order, and the owner's
 * named identities, which every call lists so the model knows who the owner
 * is even when the owner wrote nothing in the window.
 */
function entriesOf(
  window: r<ExtractionWindow>,
  limits: r<ReplyabilityLimits>,
): { entries: Entry[]; owners: ParticipantEntry[]; withoutText: number } {
  const entries: Entry[] = [];
  const senders = new Map<string, string>();
  const refs = new Map<string, string>();
  let withoutText = 0;
  for (const message of window.messages) {
    const self = window.self.has(message.senderId);
    if (message.text.trim().length === 0) {
      if (!self) withoutText += 1;
      continue;
    }
    const sender = senders.get(message.senderId) ?? `p${senders.size + 1}`;
    senders.set(message.senderId, sender);
    const id = `s${entries.length + 1}`;
    const cut = cutText(message.text, limits.messageTextBytes);
    const replyTo =
      message.replyToMessageId === undefined
        ? undefined
        : refs.get(message.replyToMessageId);
    refs.set(message.sourceMessageId, id);
    entries.push({
      message: {
        id,
        sentAt: message.sentAt,
        sender,
        text: cut.text,
        ...(replyTo === undefined ? {} : { replyTo }),
        ...(cut.truncated ? { truncated: true as const } : {}),
      },
      participant: {
        id: sender,
        name: window.names.get(message.senderId) ?? "",
        self,
      },
      sourceMessageId: message.sourceMessageId,
      incoming: !self,
    });
  }
  const owners = [...window.self].flatMap((senderId) => {
    const name = window.names.get(senderId) ?? "";
    if (name === "") return [];
    const id = senders.get(senderId) ?? `p${senders.size + 1}`;
    senders.set(senderId, id);
    return [{ id, name, self: true }];
  });
  return { entries, owners, withoutText };
}

/** The request bytes of one call's messages so far: each message, and each sender once. */
class SpanBytes {
  readonly #senders = new Set<string>();
  bytes = 0;

  constructor(
    owners: readonly r<ParticipantEntry>[],
    entries: readonly r<Entry>[],
  ) {
    for (const owner of owners) {
      this.bytes += jsonBytes(owner);
      this.#senders.add(owner.id);
    }
    for (const entry of entries) this.add(entry);
  }

  /** The bytes with `entry` added. */
  with(entry: r<Entry>): number {
    return (
      this.bytes +
      jsonBytes(entry.message) +
      (this.#senders.has(entry.participant.id)
        ? 0
        : jsonBytes(entry.participant))
    );
  }

  add(entry: r<Entry>): void {
    this.bytes = this.with(entry);
    this.#senders.add(entry.participant.id);
  }
}

/**
 * Splits the window into calls of at most `maxTargets` targets and
 * `segmentBytes`; each later call opens with the `contextMessages` messages
 * before it, which it does not classify.
 */
function spansOf(
  entries: readonly r<Entry>[],
  owners: readonly r<ParticipantEntry>[],
  limits: r<ReplyabilityLimits>,
): Span[] {
  const spans: Span[] = [];
  let span: Span = { context: 0, first: 0, end: 0 };
  let size = new SpanBytes(owners, []);
  let targets = 0;
  for (const [index, entry] of entries.entries()) {
    const full =
      index > span.first &&
      ((entry.incoming && targets >= limits.maxTargets) ||
        size.with(entry) > limits.segmentBytes);
    if (full) {
      spans.push({ ...span, end: index });
      const context = Math.min(limits.contextMessages, index);
      span = { context, first: index, end: index };
      size = new SpanBytes(owners, entries.slice(index - context, index));
      targets = 0;
    }
    size.add(entry);
    if (entry.incoming) targets += 1;
  }
  if (entries.length > span.first) spans.push({ ...span, end: entries.length });
  return spans;
}

function callOf(
  entries: readonly r<Entry>[],
  owners: readonly r<ParticipantEntry>[],
  span: r<Span>,
): ReplyabilityCall | undefined {
  const shown = entries.slice(span.first - span.context, span.end);
  const own = entries.slice(span.first, span.end);
  const targets = new Map(
    own.flatMap((entry) =>
      entry.incoming ? [[entry.message.id, entry.sourceMessageId]] : [],
    ),
  );
  if (targets.size === 0) return undefined;
  const participants = new Map(
    shown.map((entry) => [entry.participant.id, entry.participant]),
  );
  for (const owner of owners)
    if (!participants.has(owner.id)) participants.set(owner.id, owner);
  return {
    input: {
      participants: [...participants.values()],
      messages: shown.map((entry) => entry.message),
      targets: [...targets.keys()],
    },
    targets,
  };
}

/**
 * Plans one window's `classify_replyability` calls: every incoming message
 * with text is a target, and the window's messages are its context, with
 * the owner's names. A
 * window normally takes one call; a larger one is split by target count and
 * request bytes. Calls without targets are not made.
 */
export function planReplyability(
  window: r<ExtractionWindow>,
  limits: r<ReplyabilityLimits>,
): ReplyabilityPlan {
  const { entries, owners, withoutText } = entriesOf(window, limits);
  const calls = spansOf(entries, owners, limits).flatMap((span) => {
    const call = callOf(entries, owners, span);
    return call === undefined ? [] : [call];
  });
  return { calls, withoutText };
}

/** One target's classification. */
type ReplyabilityResult = {
  sourceMessageId: string;
  replyable: boolean;
};
export type ReplyabilityCheck = {
  /** The answered targets, in window order. */
  results: ReplyabilityResult[];
  /** Ids that are not this call's targets: outgoing or context messages, or invented. */
  foreign: number;
  /** Repeated answers for one target; the first answer counts. */
  duplicate: number;
  /** Targets the answer left out; they stay unflagged. */
  unanswered: number;
};

/** Keeps the answers for the call's own targets, once each, and counts the rest. */
export function checkReplyability(
  output: r<ReplyabilityOutput>,
  call: r<Pick<ReplyabilityCall, "targets">>,
): ReplyabilityCheck {
  const answers = new Map<string, boolean>();
  let foreign = 0;
  let duplicate = 0;
  for (const answer of output.targets) {
    if (!call.targets.has(answer.id)) foreign += 1;
    else if (answers.has(answer.id)) duplicate += 1;
    else answers.set(answer.id, answer.replyable);
  }
  const results = [...call.targets].flatMap(([ref, sourceMessageId]) => {
    const replyable = answers.get(ref);
    return replyable === undefined ? [] : [{ sourceMessageId, replyable }];
  });
  return {
    results,
    foreign,
    duplicate,
    unanswered: call.targets.size - answers.size,
  };
}
