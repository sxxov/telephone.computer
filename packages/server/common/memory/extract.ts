import { MAX_COMMIT_MEMORIES } from "@common/contracts/limits";
import {
  CalendarDate,
  CalendarTimeZone,
  CanonicalUtcInstant,
} from "@common/contracts/memory";
import { digest } from "@server/common/platform/digest";
import { type } from "arktype";
import { ParticipantRefs, type ParticipantEntry } from "./participants";
import { RenderedMemory, renderMemory, UNKNOWN_SPEAKER } from "./render";
import type { CalendarHead } from "./search-owner";
import type { ValidationScope } from "./validate";

// Windowed extraction (target §4.1 step 7, C98): one window's messages and
// the chat's most relevant prior memories become the `extract_window`
// input, which names everything by short refs (s1 for a message, p1 for a
// participant, m1 for a prior memory, c1 for one of its calendar entries).
// Prior memories are rendered as quoted, attributed data (render.ts). The
// model answers in refs; validation admits only refs the input showed, and
// the refs then resolve to stored identities for the commit.

const Ref = type(/^[a-z][1-9][0-9]{0,6}$/);
const Participant = type({
  "+": "reject",
  id: Ref,
  /** The participant's display name as the device knows it; empty when unknown. */
  name: type("string").atMostLength(256),
  /** Whether the participant is the chat's owner. */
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
  /** The text was cut to the evidence bound. */
  "truncated?": "true",
});
const InputCalendarHead = type({
  "+": "reject",
  id: Ref,
  kind: "'date'",
  fromDate: CalendarDate,
  toDate: CalendarDate,
}).or({
  "+": "reject",
  id: Ref,
  kind: "'instant' | 'range'",
  fromAt: CanonicalUtcInstant,
  toAt: CanonicalUtcInstant,
  timeZone: CalendarTimeZone,
});
const PriorMemory = type({
  "+": "reject",
  id: Ref,
  /** The memory as quoted data: its speaker and subject refs, when it was stated, its text. */
  memory: RenderedMemory,
  calendar: InputCalendarHead.array(),
});

/** The `extract_window` input: the call's message evidence and the prior memories it compares against. */
export const ExtractWindowInput = type({
  "+": "reject",
  /** The most memories the call may return. */
  maxMemories: type("number.integer > 0").atMost(MAX_COMMIT_MEMORIES),
  /** The call's senders, and the window's participants its prior memories name. */
  participants: Participant.array(),
  messages: Message.array().atLeastLength(1),
  memories: PriorMemory.array(),
  /**
   * The message the user asked to remember (P3-18): the call returns a memory
   * citing it when it holds anything worth remembering, whatever else the
   * window holds. A call whose segment does not hold that message has none.
   */
  "remember?": Ref,
}).narrow(
  (input) =>
    input.remember === undefined ||
    input.messages.some((message) => message.id === input.remember),
);
export type ExtractWindowInput = typeof ExtractWindowInput.infer;

/** The window's source range: its messages' first send to just after its last, end exclusive. */
export function sourceRange(sentAt: readonly string[]): {
  startAt: string;
  endAt: string;
} {
  const times = sentAt.map((at: string) => Date.parse(at));
  return {
    startAt: new Date(Math.min(...times)).toISOString(),
    endAt: new Date(Math.max(...times) + 1).toISOString(),
  };
}

/**
 * What a call's memories are checked against: the messages it showed (all
 * the window's own, so primary) with their senders, the participants it
 * listed, its prior memories and their current calendar entries, all of
 * `chatKey`, and the window's whole source range.
 */
export function scopeOf(
  input: r<ExtractWindowInput>,
  chatKey: string,
  range: r<{ startAt: string; endAt: string }>,
): ValidationScope {
  return {
    chatKey,
    range,
    maxMemories: input.maxMemories,
    messages: new Map(
      input.messages.map((message) => [
        message.id,
        {
          chatKey,
          sentAt: message.sentAt,
          sender: message.sender,
          primary: true,
        },
      ]),
    ),
    participants: new Set(input.participants.map((item) => item.id)),
    memories: new Map(input.memories.map((memory) => [memory.id, chatKey])),
    heads: new Map(
      input.memories.flatMap((memory) =>
        memory.calendar.map((entry) => [entry.id, memory.id] as const),
      ),
    ),
  };
}

/**
 * The idempotency key of a window's results (target §3): its inputs, model and
 * prompt. A remember request's window (P3-18) adds the request, so a second
 * request for the same message is extracted afresh and never answered from the
 * first one's receipt.
 */
export function extractionKey(
  inputs: r<{
    chatKey: string;
    windowDigest: string;
    model: string;
    promptRev: string;
    rememberRequestId?: string;
  }>,
): string {
  return digest("extraction.v1", {
    chatKey: inputs.chatKey,
    windowDigest: inputs.windowDigest,
    model: inputs.model,
    promptRev: inputs.promptRev,
    ...(inputs.rememberRequestId === undefined
      ? {}
      : { rememberRequestId: inputs.rememberRequestId }),
  });
}

/** One message of a window, as the worker folds its parts. Its text is content: worker memory only. */
export type WindowMessage = {
  sourceMessageId: string;
  revision: string;
  /** Canonical UTC instant. */
  sentAt: string;
  senderId: string;
  /** The parts' text joined in stream order; empty for a message that is only media. */
  text: string;
  /** Media parts that media normalization gave no text (skipped, not streamed, or unreadable). */
  mediaParts: number;
  replyToMessageId?: string;
};
/** One window to extract: its chat, its messages in order and who sent them. */
export type ExtractionWindow = {
  chatKey: string;
  messages: readonly WindowMessage[];
  /** Display names by sender id, as the device sent them. */
  names: ReadonlyMap<string, string>;
  /** The owner's own sender ids. */
  self: ReadonlySet<string>;
};
/** A prior memory as memory context returns it, most relevant first. */
export type ContextMemory = {
  id: string;
  text: string;
  /** Stored sender refs (participants.ts); null when the memory has none. */
  speakerRef: string | null;
  subjectRef: string | null;
  sourceStartAt: string;
  sourceEndAt: string;
  calendar: readonly CalendarHead[];
};
/** The caller's bounds (target §12: libraries take limits as parameters). */
export type ExtractionLimits = {
  /** Memories one window may yield across all its calls. */
  maxMemories: number;
  /** Request bytes of messages and senders one call carries; a longer window takes several calls. */
  segmentBytes: number;
  /** Request bytes of one message's text; a longer text is cut and marked `truncated`. */
  messageTextBytes: number;
  /** Request bytes of prior memories one call carries, with the participants they name; less relevant ones past it are left out. */
  contextBytes: number;
};
/** How refs resolve to stored identities. */
export type ExtractionRefs = {
  messages: ReadonlyMap<string, r<WindowMessage>>;
  /** Participant ref → stored sender ref. */
  participants: ReadonlyMap<string, string>;
  memories: ReadonlyMap<string, string>;
  calendar: ReadonlyMap<string, string>;
};
export type ExtractionPlan = {
  /** One call per segment of the window; none when the window has no text. */
  calls: { input: ExtractWindowInput; scope: ValidationScope }[];
  refs: ExtractionRefs;
  mediaSkipped: number;
  textTruncated: number;
};
type MessageEntry = ExtractWindowInput["messages"][number];
type Segment = {
  messages: MessageEntry[];
  participants: ParticipantEntry[];
  bytes: number;
};

/**
 * Bytes `value` takes in the request: the input travels as a JSON string
 * inside the request's JSON, so it is encoded twice and escapes grow twice.
 */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(JSON.stringify(value)), "utf8");
}
// What jsonBytes adds around a string's own characters: its quotes, encoded twice.
const STRING_OVERHEAD = jsonBytes("");

/** `text` cut so it takes at most `maxBytes` in the request (quotes aside), at a code point. */
export function cutText(text: string, maxBytes: number) {
  if (jsonBytes(text) - STRING_OVERHEAD <= maxBytes)
    return { text, truncated: false };
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    bytes += jsonBytes(char) - STRING_OVERHEAD;
    if (bytes > maxBytes) break;
    end += char.length;
  }
  return { text: text.slice(0, end), truncated: true };
}

type PriorContext = {
  entries: ExtractWindowInput["memories"];
  /** The window's participants the entries name, listed with every call's participants. */
  participants: ParticipantEntry[];
};

/**
 * Prior memories under refs, most relevant first, rendered as quoted data
 * within the context bound. A speaker or subject who is one of the window's
 * participants is named by ref and listed with the calls' participants; any
 * other speaker is `unknown`, and any other subject is left out.
 */
function contextEntries(
  prior: readonly r<ContextMemory>[],
  maxBytes: number,
  refs: re<{ memories: Map<string, string>; calendar: Map<string, string> }>,
  participants: wr<ParticipantRefs>,
): PriorContext {
  const context: PriorContext = { entries: [], participants: [] };
  let bytes = 0;
  for (const memory of prior) {
    const ref = `m${refs.memories.size + 1}`;
    const calendar = memory.calendar.map((head, index) => ({
      ...head,
      id: `c${refs.calendar.size + index + 1}`,
    }));
    const speaker = participants.known(memory.speakerRef);
    const subject = participants.known(memory.subjectRef);
    const named = new Map(
      [speaker, subject].flatMap((item) =>
        item === undefined ||
        context.participants.some((listed) => listed.id === item.id)
          ? []
          : [[item.id, item] as const],
      ),
    );
    const entry = {
      id: ref,
      memory: renderMemory({
        speaker: speaker?.id ?? UNKNOWN_SPEAKER,
        ...(subject === undefined ? {} : { subject: subject.id }),
        time: memory.sourceStartAt,
        text: memory.text,
      }),
      calendar,
    };
    bytes += jsonBytes(entry);
    for (const item of named.values()) bytes += jsonBytes(item);
    if (bytes > maxBytes) break;
    refs.memories.set(ref, memory.id);
    memory.calendar.forEach((head, index) =>
      refs.calendar.set(calendar[index]!.id, head.id),
    );
    context.entries.push(entry);
    context.participants.push(...named.values());
  }
  return context;
}

class SegmentPlanner {
  readonly segments: Segment[] = [];
  readonly messages = new Map<string, r<WindowMessage>>();
  readonly participants: ParticipantRefs;
  readonly #refByMessage = new Map<string, string>();
  readonly #limits: r<ExtractionLimits>;
  /** The ref of the message a remember request names, once the window shows it. */
  rememberRef: string | undefined;
  readonly #remember: string | undefined;
  #current: Segment = { messages: [], participants: [], bytes: 0 };
  mediaSkipped = 0;
  textTruncated = 0;

  constructor(
    window: r<ExtractionWindow>,
    limits: r<ExtractionLimits>,
    remember: string | undefined,
  ) {
    this.participants = new ParticipantRefs(window);
    this.#limits = limits;
    this.#remember = remember;
  }

  add(message: r<WindowMessage>): void {
    this.mediaSkipped += message.mediaParts;
    if (message.text.trim().length === 0) return;
    const ref = `s${this.messages.size + 1}`;
    const cut = cutText(message.text, this.#limits.messageTextBytes);
    if (cut.truncated) this.textTruncated += 1;
    const participant = this.participants.of(message.senderId);
    const replyTo =
      message.replyToMessageId === undefined
        ? undefined
        : this.#refByMessage.get(message.replyToMessageId);
    const entry: MessageEntry = {
      id: ref,
      sentAt: message.sentAt,
      sender: participant.id,
      text: cut.text,
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(cut.truncated ? { truncated: true as const } : {}),
    };
    this.messages.set(ref, message);
    this.#refByMessage.set(message.sourceMessageId, ref);
    if (message.sourceMessageId === this.#remember) this.rememberRef = ref;
    this.#place(entry, participant);
  }

  #place(entry: r<MessageEntry>, participant: r<ParticipantEntry>): void {
    const known = (segment: r<Segment>) =>
      segment.participants.some((item) => item.id === participant.id);
    const size = (segment: r<Segment>) =>
      jsonBytes(entry) + (known(segment) ? 0 : jsonBytes(participant));
    if (
      this.#current.messages.length > 0 &&
      this.#current.bytes + size(this.#current) > this.#limits.segmentBytes
    ) {
      this.segments.push(this.#current);
      this.#current = { messages: [], participants: [], bytes: 0 };
    }
    this.#current.bytes += size(this.#current);
    if (!known(this.#current)) this.#current.participants.push(participant);
    this.#current.messages.push(entry);
  }

  finish(): Segment[] {
    if (this.#current.messages.length > 0) this.segments.push(this.#current);
    return this.segments;
  }
}

/**
 * Plans one window's `extract_window` calls: messages with text in order
 * (media-only messages are counted as skipped), split into segments within
 * `segmentBytes`, each with its senders, the prior memories that fit
 * `contextBytes` and the participants they name, and each allowed an equal
 * share of `maxMemories` (at least one). A window without text plans no call
 * and yields no memories. `remember` names the source message of a remember
 * request (P3-18): the call whose segment holds it carries the hint; a message
 * without text is not shown, so no call does.
 */
export function planExtraction(
  window: r<ExtractionWindow>,
  prior: readonly r<ContextMemory>[],
  limits: r<ExtractionLimits>,
  remember?: string,
): ExtractionPlan {
  const planner = new SegmentPlanner(window, limits, remember);
  for (const message of window.messages) planner.add(message);
  const segments = planner.finish();
  const memories = new Map<string, string>();
  const calendar = new Map<string, string>();
  const context =
    segments.length === 0
      ? { entries: [], participants: [] }
      : contextEntries(
          prior,
          limits.contextBytes,
          { memories, calendar },
          planner.participants,
        );
  const range =
    planner.messages.size === 0
      ? undefined
      : sourceRange([...planner.messages.values()].map((item) => item.sentAt));
  const maxMemories = Math.max(
    1,
    Math.floor(limits.maxMemories / Math.max(segments.length, 1)),
  );
  return {
    calls: segments.map((segment) => {
      const input: ExtractWindowInput = {
        maxMemories,
        participants: [
          ...segment.participants,
          ...context.participants.filter(
            (item) => !segment.participants.some(({ id }) => id === item.id),
          ),
        ],
        messages: segment.messages,
        memories: context.entries,
        ...(planner.rememberRef !== undefined &&
        segment.messages.some((item) => item.id === planner.rememberRef)
          ? { remember: planner.rememberRef }
          : {}),
      };
      return { input, scope: scopeOf(input, window.chatKey, range!) };
    }),
    refs: {
      messages: planner.messages,
      participants: planner.participants.stored,
      memories,
      calendar,
    },
    mediaSkipped: planner.mediaSkipped,
    textTruncated: planner.textTruncated,
  };
}
