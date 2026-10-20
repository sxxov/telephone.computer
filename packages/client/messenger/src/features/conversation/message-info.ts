import type {
  MessageReceipt,
  ReadMessageInfoResponse,
} from "@common/contracts/native/message-actions";
import type { Profile } from "@common/contracts/native/read-model";
import { formatTimeOrDay } from "../../lib/format";
import { senderLabel } from "../../lib/names";

/** One person of a receipt list: their name, the way the app names people (C122), and when. */
export type ReceiptRow = {
  readonly userId: string;
  readonly name: string;
  readonly time: string;
};

/** The two lists of a message's info, and how many people each leaves out. */
export type InfoSections = {
  /** The people who read the message, the earliest first. */
  readonly read: readonly ReceiptRow[];
  readonly readMore: number;
  /** The people it reached who have not read it. */
  readonly delivered: readonly ReceiptRow[];
  readonly deliveredMore: number;
};

function rows(
  people: readonly r<MessageReceipt>[],
  profiles: ReadonlyMap<string, r<Profile>>,
  now: number,
): readonly ReceiptRow[] {
  return people.map((person: r<MessageReceipt>): ReceiptRow => ({
    userId: person.userId,
    name: senderLabel(person.userId, profiles.get(person.userId)).text,
    time: formatTimeOrDay(person.at, { now }),
  }));
}

/** The ids whose names the info needs, sorted and without repeats. */
export function infoRefs(info: r<ReadMessageInfoResponse>): readonly string[] {
  return [
    ...new Set(
      [...info.read.people, ...info.delivered.people].map(
        (person: r<MessageReceipt>) => person.userId,
      ),
    ),
  ].sort();
}

/**
 * A message's info as the screen shows it: who read it, and who it reached
 * without reading it (a person who read it was delivered it, so they are
 * listed once). The lists are one page long, so each says how many it leaves
 * out.
 */
export function infoSections(
  info: r<ReadMessageInfoResponse>,
  profiles: ReadonlyMap<string, r<Profile>>,
  now: number,
): InfoSections {
  const readers = new Set(
    info.read.people.map((person: r<MessageReceipt>) => person.userId),
  );
  const waiting = info.delivered.people.filter(
    (person: r<MessageReceipt>) => !readers.has(person.userId),
  );
  return {
    read: rows(info.read.people, profiles, now),
    readMore: Math.max(0, info.read.total - info.read.people.length),
    delivered: rows(waiting, profiles, now),
    deliveredMore: Math.max(
      0,
      info.delivered.total - info.delivered.people.length,
    ),
  };
}
