import {
  ListFooter,
  ListHeader,
  ListStatus,
  MemoryRow,
  Row,
  RowSkeleton,
  Shimmer,
} from "../../../ui";
import type { MemoryResult } from "../../memories/results";
import { memoryRowOf } from "../../memories/memory-row";
import type { NoteAction, SearchItem } from "../items";
import type { SearchRow } from "../merge";
import { MessageResultRow, SenderResultRow } from "./MessageResultRow";

/** What the list's rows do when pressed, and what they need to draw. */
export type SearchItemActions = {
  /** The words searched for, marked in message snippets. */
  query: string;
  /** The search is of one chat. */
  inChat: boolean;
  now: number;
  onRestore: (text: string) => void;
  onShowAllRecents: () => void;
  onOpenMessage: (row: r<SearchRow>) => void;
  onOpenSources: (memory: r<MemoryResult>) => void;
  onViewAll: (section: "messages" | "memories") => void;
  onNote: (action: NoteAction) => void;
};

type Note = Extract<SearchItem, { kind: "note" }>;

/**
 * A note under a section: the quiet caption under the group, what is being
 * waited for with the spinner, a failure with Try again, more to read, or
 * words in the list's place.
 */
function NoteView(
  props: r<{ note: Note; onNote: (action: NoteAction) => void }>,
) {
  const { note } = props;
  const { action } = note;
  if (note.tone === "footer") return <ListFooter text={note.text} />;
  if (note.busy === true)
    return <ListStatus state="loading" label={note.text} />;
  if (action === "retry-messages" || action === "retry-memories")
    return (
      <ListStatus
        state="failed"
        label={note.text}
        onRetry={() => props.onNote(action)}
      />
    );
  if (action !== undefined)
    return (
      <ListStatus
        state="more"
        label={note.text}
        onMore={() => props.onNote(action)}
      />
    );
  return <ListStatus state="empty" label={note.text} />;
}

/** The seeded widths a placeholder row takes, in turn down a section, so its rows do not all end in the same place. */
const SEEDS = [0, 1, 2] as const;

/**
 * A row of a section that is still being searched (OWN-6, T13): the message row's own shape (its chat's avatar, the
 * name and time, one line of snippet), in the section's group, the first row naming the wait for a screen reader.
 */
function SearchSkeletonRow(
  props: r<{ section: "messages" | "memories"; segment: SearchRowSegment }>,
) {
  const { index } = props.segment;
  return (
    <Shimmer
      {...(index === 0
        ? {
            label:
              props.section === "messages"
                ? "Searching messages"
                : "Searching memories",
          }
        : {})}
    >
      <RowSkeleton
        density="chat"
        leading="avatar"
        subtitle
        time
        seed={SEEDS[index % SEEDS.length] ?? 0}
        segment={props.segment}
      />
    </Shimmer>
  );
}

type SearchRowSegment = r<{ index: number; count: number }>;

/** A section's placeholder rows as a group, for the rows that are leaving as its results arrive. */
export function SearchSkeletonRows(
  props: r<{ section: "messages" | "memories"; count: number }>,
) {
  return (
    <>
      {Array.from({ length: props.count }, (_, index: number) => (
        <SearchSkeletonRow
          key={index}
          section={props.section}
          segment={{ index, count: props.count }}
        />
      ))}
    </>
  );
}

/**
 * One item of Search's list on the kit: a section's header, a recent search
 * (the clock leading it), "View all…", a message, a memory (`MemoryRow`, the
 * one memory row), each a segment of its section's group, or a note.
 */
export function SearchItemView(
  props: r<{ item: SearchItem; first: boolean; actions: SearchItemActions }>,
) {
  const { item, actions } = props;
  switch (item.kind) {
    case "header":
      return <ListHeader title={item.title} first={props.first} />;
    case "recent":
      return (
        <Row
          density="setting"
          title={item.text}
          leading={{ kind: "icon", icon: "clock" }}
          segment={item.segment}
          onPress={() => actions.onRestore(item.text)}
        />
      );
    case "showAllRecents":
      return (
        <Row
          density="setting"
          title="View all recent searches…"
          trailing={{ kind: "chevron" }}
          segment={item.segment}
          onPress={actions.onShowAllRecents}
        />
      );
    case "message": {
      // In a group chat's own search every result is from that chat: the sender is who tells them apart.
      const Result =
        actions.inChat && item.row.chat?.summary.kind === "group"
          ? SenderResultRow
          : MessageResultRow;
      return (
        <Result
          row={item.row}
          query={actions.query}
          now={actions.now}
          segment={item.segment}
          onOpen={actions.onOpenMessage}
        />
      );
    }
    case "memory":
      return (
        <MemoryRow
          {...memoryRowOf(item.memory, actions.now)}
          segment={item.segment}
          onPress={() => actions.onOpenSources(item.memory)}
        />
      );
    case "viewAll":
      return (
        <Row
          density="setting"
          title={
            item.section === "messages"
              ? "View all messages…"
              : "View all memories…"
          }
          trailing={{ kind: "chevron" }}
          segment={item.segment}
          onPress={() => actions.onViewAll(item.section)}
        />
      );
    case "skeleton":
      return (
        <SearchSkeletonRow section={item.section} segment={item.segment} />
      );
    case "note":
      return <NoteView note={item} onNote={actions.onNote} />;
  }
}
