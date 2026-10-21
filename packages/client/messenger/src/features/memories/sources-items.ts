import type { SourceNetwork } from "@common/contracts/source";
import { formatDayTime } from "../../lib/format";
import type { DeleteStep } from "./deletion";
import { memoryHeadingOf, type MemoryRowFacts } from "./memory-row";
import { citedFromLabel, type MemoryResult } from "./results";
import type { SourceDisplay, SourceEntry } from "./sources";

/** Said under the sources, whoever's memory it is. */
const STAYS_ON_PHONE =
  "Message text stays on the phone it was sent from. Only the memory is shared.";

/** A row's place in its group, as the kit's rows take it. */
type Placed = { segment: { index: number; count: number } };

/** Why a cited message is not shown, with the glyph that says so. */
type Absence = {
  icon: "clock" | "info" | "lock";
  text: string;
};

/** A row of one of the sheet's groups. */
type GroupRow =
  | {
      kind: "chat";
      key: string;
      title: string;
      subtitle: string;
      avatar: { name: string; seed: string; network: SourceNetwork | null };
    }
  | { kind: "quote"; key: string; text: string }
  | { kind: "open"; key: string }
  | ({ kind: "absent"; key: string } & Absence)
  | { kind: "delete"; key: string; deleting: boolean }
  | { kind: "deleteFailed"; key: string };

/** One item of the Sources sheet's list, in the order it is drawn. */
export type SourcesItem =
  | { kind: "memory"; key: string; memory: MemoryRowFacts }
  | { kind: "header"; key: string; title: string }
  | { kind: "footer"; key: string; text: string }
  | (GroupRow & Placed);

/** The line of secondary text for a message that is not shown, with its glyph. */
function absence(display: r<SourceDisplay>): Absence | null {
  switch (display.kind) {
    case "checking":
      return { icon: "clock", text: "Looking on this phone…" };
    case "deleted":
      return { icon: "info", text: "Deleted from the phone" };
    case "unchecked":
      return { icon: "info", text: "Could not check this phone" };
    case "other":
      return {
        icon: "lock",
        text: `${display.owner}'s message — only ${display.owner} can open it`,
      };
    case "present":
      return null;
  }
}

/** Rows of one group, each told its place in it. */
function placed(rows: readonly GroupRow[]): SourcesItem[] {
  return rows.map((row: r<GroupRow>, index: number) => ({
    ...row,
    segment: { index, count: rows.length },
  }));
}

/**
 * One cited message as a group of its own: its chat with the avatar, sender
 * and time; then its one-line quote and Open in chat while the message is on
 * this phone, or why it is not shown.
 */
function sourceGroup(
  memory: r<MemoryResult>,
  source: r<SourceEntry>,
  now: number,
): SourcesItem[] {
  const { chat } = memory;
  const when = formatDayTime(source.sentAt, { now });
  const who = [source.sender, when].filter(
    (part: string | null) => part !== null && part !== "",
  );
  const missing = absence(source.display);
  const { display } = source;
  const rows: GroupRow[] = [
    {
      kind: "chat",
      key: `${source.key}:chat`,
      title: chat.title,
      subtitle: who.join(" · "),
      avatar: {
        name: chat.title,
        seed: chat.chatKey ?? chat.title,
        network: chat.network,
      },
    },
  ];
  if (display.kind === "present")
    rows.push(
      {
        kind: "quote",
        key: `${source.key}:quote`,
        text: `“${display.message.snippet}”`,
      },
      { kind: "open", key: `${source.key}:open` },
    );
  if (missing !== null)
    rows.push({ kind: "absent", key: `${source.key}:absent`, ...missing });
  return placed(rows);
}

/**
 * The Sources sheet's list for one memory (ui.md 3.8): the memory with whose
 * it is and the Space and day, "Cited from N messages", each cited message as
 * a group, the note about where message text stays, and for the person's own
 * memory the destructive Delete (with why a delete failed under it).
 */
export function sourcesItems(
  memory: r<MemoryResult>,
  sources: readonly r<SourceEntry>[],
  step: DeleteStep,
  now: number,
): readonly SourcesItem[] {
  const remove: GroupRow[] = [
    { kind: "delete", key: "delete", deleting: step === "deleting" },
  ];
  if (step === "failed") remove.push({ kind: "deleteFailed", key: "failed" });
  return [
    { kind: "memory", key: "memory", memory: memoryHeadingOf(memory, now) },
    {
      kind: "header",
      key: "header",
      title: citedFromLabel(memory.citations.length),
    },
    ...sources.flatMap((source: r<SourceEntry>) =>
      sourceGroup(memory, source, now),
    ),
    { kind: "footer", key: "footer", text: STAYS_ON_PHONE },
    ...(memory.owner.kind === "own" ? placed(remove) : []),
  ];
}
