import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SendRecord } from "@common/contracts/native/send";
import { attachmentLabel } from "../composer/attachment";
import type { LiveSend, SendEntry } from "../composer/live-send";
import type { MessageRow, TimelineRow } from "./bubbles";
import { sendMark, type PendingSend } from "./sends";

/*
 * One timeline (C150). A conversation is one list in time order: the messages
 * the source has confirmed, and after them the user's sends it has not echoed
 * yet, each from the moment of the tap. A send's row has one key from the tap
 * to its echo (`send:<command id>`), and the echoed message takes that key, so
 * the list shows one row that changes in place: no second row, no jump.
 *
 * The two reads that make the list (the messages, the saved sends) are made
 * and answered separately, in either order, so the match of a send with its
 * echo cannot wait for both: the saved send names its echo once the runtime
 * has bound it; until then (and when only the messages have answered) the first
 * message of the user's after the send was first drawn that says the same words
 * is its echo.
 */

/** What this run saw of a send while it was drawn: its words (a saved send loses them at the echo) and where the list ended then. */
type SeenSend = {
  readonly entry: r<SendEntry>;
  /** The newest confirmed sequence when the send was first drawn: its echo is a message after it. */
  readonly baseline: string | null;
};
export type SeenSends = ReadonlyMap<string, SeenSend>;

export type OneTimelineInput = {
  /** The confirmed messages, oldest first. */
  events: readonly r<TimelineEvent>[];
  /** The chat's saved sends, newest first, as many pages as are loaded. */
  records: readonly r<SendRecord>[];
  /** The chat's latest send as this run knows it, until the runtime's list has it. */
  live: r<LiveSend> | null;
  /** The composer is telling that the live send was refused (nothing was saved, so the list never has it). */
  refusalShown: boolean;
  seen: SeenSends;
  /** The draft still holds the latest send and may send it again. */
  retryable: boolean;
};

export type OneTimeline = {
  /** The messages, then the sends not echoed yet as messages of the user's: oldest first. */
  events: readonly r<TimelineEvent>[];
  /** The row key of every message that echoes a send (by its sequence): the send's own key. */
  keys: ReadonlyMap<string, string>;
  /** How each send that is not echoed yet stands, by its row key. */
  pending: ReadonlyMap<string, PendingSend>;
  /** The sequences of the rows made for pending sends: they are not messages of the phone's read model. */
  rowSequences: ReadonlySet<string>;
  /** The newest confirmed message's sequence. */
  newest: string | null;
  /** What this run has seen, to hand to the next call. */
  seen: SeenSends;
};

/** The first sequence of the rows made for pending sends: above any the phone's own read model gives. */
const PENDING_SEQUENCE = "9000000000000000";

/** The row key of a send, from the tap and after the echo. */
function sendKey(commandId: string): string {
  return `send:${commandId}`;
}

/** Orders decimal observation sequences without parsing them. */
function compare(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

type Known = { entry: r<SendEntry>; record: r<SendRecord> | null };

function entryOf(record: r<SendRecord>): r<SendEntry> {
  return {
    commandId: record.commandId,
    status: record.status,
    submittedAt: record.submittedAt,
    text: record.text,
    replyTo: record.replyTo,
    ...(record.attachment === undefined
      ? {}
      : { attachment: record.attachment }),
  };
}

/**
 * Every send to place, oldest first: the saved ones, then the live send while
 * the list lacks it. A saved live send the list lacks is bridged only when
 * this run had drawn it; a refused one has no record and stays for as long as
 * the composer tells the refusal.
 */
function sendsToPlace(input: r<OneTimelineInput>): readonly Known[] {
  const known: Known[] = [...input.records]
    .reverse()
    .map((record: r<SendRecord>) => ({ entry: entryOf(record), record }));
  const { live } = input;
  const listed =
    live !== null &&
    input.records.some((record) => record.commandId === live.entry.commandId);
  if (live !== null && !listed) {
    if (live.refused) {
      if (input.refusalShown)
        known.push({
          entry: { ...live.entry, status: "permanent_failure" },
          record: null,
        });
    } else if (
      live.entry.status === "queued" ||
      input.seen.has(live.entry.commandId)
    )
      known.push({ entry: live.entry, record: null });
  }
  // The time of the tap orders them; equal times keep the order they came in.
  return known.sort(
    (left: r<Known>, right: r<Known>) =>
      Date.parse(left.entry.submittedAt) - Date.parse(right.entry.submittedAt),
  );
}

/** The words and attachment a send shows: its own, or what this run saw before the echo took them off the saved send. */
function shownOf(known: r<Known>, seen: r<SeenSend> | undefined) {
  const text = known.entry.text ?? seen?.entry.text ?? null;
  const attachment = known.entry.attachment ?? seen?.entry.attachment;
  return {
    text: text === null || text === "" ? null : text,
    attachment: attachment === undefined ? null : attachmentLabel(attachment),
  };
}

type Shown = ReturnType<typeof shownOf>;

/** Whether a message of the user's says what a send said. */
function says(event: r<TimelineEvent>, shown: r<Shown>): boolean {
  if (event.removed) return false;
  if (shown.attachment !== null && event.media === null) return false;
  return event.text.trim() === (shown.text ?? "").trim();
}

/** A send that went out can have been echoed; one that failed cannot. */
function mayBeEchoed(known: r<Known>): boolean {
  return (
    known.entry.status === "queued" ||
    known.entry.status === "source_confirmed" ||
    known.entry.status === "outcome_unknown"
  );
}

/** The message that echoes a send: the one its saved record names, or the first of the user's after it was drawn that says the same. */
function echoOf(
  known: r<Known>,
  shown: r<Shown>,
  baseline: string | null,
  input: r<OneTimelineInput>,
  taken: ReadonlySet<string>,
): r<TimelineEvent> | undefined {
  const named = known.record?.echo ?? null;
  if (named !== null)
    return input.events.find((event) => event.messageId === named.messageId);
  if (!mayBeEchoed(known)) return undefined;
  return input.events.find(
    (event) =>
      event.fromMe &&
      !taken.has(event.sequence) &&
      (baseline === null || compare(event.sequence, baseline) > 0) &&
      says(event, shown),
  );
}

/** The loaded message a reply send quotes; null when the send replies to none, or to one that is not loaded. */
function quotedBy(
  known: r<Known>,
  events: readonly r<TimelineEvent>[],
): r<TimelineEvent> | null {
  const quoted = known.entry.replyTo ?? null;
  if (quoted === null) return null;
  const ofMessage = events.filter(
    (event: r<TimelineEvent>) => event.messageId === quoted.messageId,
  );
  // The part it names, else the message's first part: a reply names a message, and the quote shows its words.
  return (
    ofMessage.find(
      (event: r<TimelineEvent>) => event.partId === quoted.partId,
    ) ??
    ofMessage[0] ??
    null
  );
}

/** The row of a pending send, as a message of the user's that is last in the list. */
function pendingEvent(
  known: r<Known>,
  shown: r<Shown>,
  index: number,
): TimelineEvent {
  return {
    sequence: `${PENDING_SEQUENCE}${String(index).padStart(3, "0")}`,
    messageId: `pending-${known.entry.commandId}`,
    partId: "",
    senderId: "me",
    fromMe: true,
    // On its way: the clock is drawn from the send's mark, not from a receipt.
    status: null,
    sentAt: known.entry.submittedAt,
    text: shown.text ?? "",
    edited: false,
    removed: false,
    replyTo: known.entry.replyTo ?? null,
    media: null,
    mediaKind: null,
    mediaName: null,
    mediaSize: null,
    mediaDurationMs: null,
  };
}

/**
 * The messages and the user's sends as one list (see the note above). A send
 * the source echoed is not a row of its own: its message takes its key. A send
 * the list has not echoed is the user's message at the end, with how it stands;
 * a removed echo shows nothing; and a saved send whose words this run never saw
 * (a chat opened after the echo) is the message alone.
 */
export function oneTimeline(input: r<OneTimelineInput>): OneTimeline {
  const newest = input.events.at(-1)?.sequence ?? null;
  const seen = new Map(input.seen);
  const keys = new Map<string, string>();
  const pending = new Map<string, PendingSend>();
  const rowSequences = new Set<string>();
  const rows: TimelineEvent[] = [];
  // A message a saved send names is that send's: no other send takes it by its words.
  const taken = new Set<string>(
    input.records.flatMap((record: r<SendRecord>) => {
      const named = record.echo;
      const event =
        named === null
          ? undefined
          : input.events.find((found) => found.messageId === named.messageId);
      return event === undefined ? [] : [event.sequence];
    }),
  );
  const all = sendsToPlace(input);
  all.forEach((known: r<Known>) => {
    const { commandId } = known.entry;
    const before = seen.get(commandId);
    const shown = shownOf(known, before);
    if (known.record?.removed === true) return;
    if (shown.text === null && shown.attachment === null) return;
    const baseline = before === undefined ? newest : before.baseline;
    seen.set(commandId, {
      entry: {
        ...known.entry,
        text: shown.text,
        ...(known.entry.attachment === undefined
          ? before?.entry.attachment === undefined
            ? {}
            : { attachment: before.entry.attachment }
          : { attachment: known.entry.attachment }),
      },
      baseline,
    });
    const echo = echoOf(known, shown, baseline, input, taken);
    if (echo !== undefined) {
      taken.add(echo.sequence);
      keys.set(echo.sequence, sendKey(commandId));
      return;
    }
    const event = pendingEvent(known, shown, rows.length);
    rows.push(event);
    rowSequences.add(event.sequence);
    keys.set(event.sequence, sendKey(commandId));
    pending.set(sendKey(commandId), {
      commandId,
      mark: sendMark(known.entry),
      attachment: shown.attachment,
      retry: false,
      at: Date.parse(known.entry.submittedAt),
      quote: quotedBy(known, input.events),
    });
  });
  // Only the newest send that failed offers a retry: the draft holds that one.
  const last = rows.at(-1);
  const lastKey = last === undefined ? null : keys.get(last.sequence);
  const final =
    lastKey === null || lastKey === undefined
      ? undefined
      : pending.get(lastKey);
  if (final !== undefined && input.retryable && final.mark === "not_sent")
    pending.set(sendKey(final.commandId), { ...final, retry: true });
  return {
    events: rows.length === 0 ? input.events : [...input.events, ...rows],
    keys,
    pending,
    rowSequences,
    newest,
    seen,
  };
}

/**
 * The rows with the keys the sends give them: a send's row keeps its key from
 * the tap, through its echo, so the list changes it in place. A day label goes
 * with the message it opens.
 */
export function rekeyed(
  rows: readonly r<TimelineRow>[],
  keys: ReadonlyMap<string, string>,
): readonly TimelineRow[] {
  if (keys.size === 0) return rows as readonly TimelineRow[];
  return rows.map((row: r<TimelineRow>, index: number): TimelineRow => {
    if (row.kind === "message") {
      const key = keys.get(row.event.sequence);
      return key === undefined ? row : { ...(row as MessageRow), key };
    }
    const next = rows[index + 1];
    const key =
      next?.kind === "message" ? keys.get(next.event.sequence) : undefined;
    return key === undefined ? row : { ...row, key: `day-${key}` };
  });
}
