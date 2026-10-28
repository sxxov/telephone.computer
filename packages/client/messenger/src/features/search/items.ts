import type { SourceNetwork } from "@common/contracts/source";
import {
  RECENT_SEARCHES_SHOWN,
  SEARCH_ALL_MEMORIES,
  SEARCH_ALL_MESSAGES,
  SEARCH_SORTED_ROWS_MAX,
} from "../../limits";
import { networkLabel } from "../../lib/network";
import type { MemoryResult } from "../memories/results";
import type { SearchRow } from "./merge";
import { sortMemories, sortRows } from "./results";
import type { SearchState } from "./state";
import { reading } from "../../lib/copy";

/** What tapping a note does. */
export type NoteAction =
  "load-more" | "load-more-memories" | "retry-messages" | "retry-memories";

/**
 * Where a row sits in its section's group: the first and last rows take the
 * group's outer corners, and the last draws no divider under it. `segment`
 * is the same place as the kit's rows take it.
 */
type Placed = {
  first: boolean;
  last: boolean;
  segment: { index: number; count: number };
};

/** One row of the Search list, in the order it is drawn. */
export type SearchItem =
  | { kind: "header"; key: string; title: string }
  | ({ kind: "recent"; key: string; text: string } & Placed)
  | ({ kind: "showAllRecents"; key: string } & Placed)
  | ({ kind: "message"; key: string; row: r<SearchRow> } & Placed)
  | ({ kind: "memory"; key: string; memory: r<MemoryResult> } & Placed)
  | ({
      kind: "viewAll";
      key: string;
      section: "messages" | "memories";
    } & Placed)
  /** A placeholder row of a section whose results are still being searched (OWN-6): the heading stays, its rows wait. */
  | ({
      kind: "skeleton";
      key: string;
      section: "messages" | "memories";
    } & Placed)
  | {
      kind: "note";
      key: string;
      text: string;
      /** `footer` is the quiet caption under a section. */
      tone: "info" | "error" | "footer";
      action?: NoteAction;
      /** The note says what is being waited for: it is drawn with the system's activity indicator. */
      busy?: true;
    };

/** The messages found so far, as `useMessageSearch` reports them. */
type MessagesFound = {
  readonly rows: readonly r<SearchRow>[];
  readonly searching: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly failed: readonly SourceNetwork[];
  readonly indexing: boolean;
};

/** The memories found so far, as `useMemoryResults` reports them. */
export type MemoriesFound = {
  readonly results: readonly r<MemoryResult>[];
  readonly pending: boolean;
  readonly failed: boolean;
  /** Other members' memories were not all read: some may be missing. */
  readonly partial: boolean;
  /** More memories follow the ones read. */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  /** Why memories cannot be searched at all, such as not being signed in; null when they can. */
  readonly unavailable: string | null;
};

/** Everything the list is built from. */
export type SearchView = {
  readonly state: r<SearchState>;
  /** The search is of one chat. */
  readonly inChat: boolean;
  readonly recents: readonly string[];
  /** "View all recent searches…" was chosen. */
  readonly allRecents: boolean;
  readonly messages: r<MessagesFound>;
  readonly memories: r<MemoriesFound>;
};

type ListedItem = Extract<SearchItem, Placed>;
type Unplaced = ListedItem extends infer Item
  ? Item extends ListedItem
    ? Omit<Item, keyof Placed>
    : never
  : never;

/** Rows of one section, each told whether it starts or ends the section's group. */
function placed(rows: readonly r<Unplaced>[]): ListedItem[] {
  const final = rows.length - 1;
  return rows.map(
    (row: r<Unplaced>, index: number) =>
      ({
        ...row,
        first: index === 0,
        last: index === final,
        segment: { index, count: rows.length },
      }) as ListedItem,
  );
}

/**
 * How many placeholder rows a waiting section draws: one. How many results come is not known until they do, so the
 * placeholder is the one row every answer has at least; a section answering with more grows below it, and one that
 * answers with none says so (a placeholder per row the All scope shows made every shorter answer move the sections
 * below it by the rows it had not got, the art director's Search check).
 */
const WAITING_ROWS = 1;

/**
 * The rows a section waits for: placeholder rows in the section's group, under its heading, which is there from the
 * first frame (OWN-6, T13).
 */
function skeletonRows(
  section: "messages" | "memories",
  count: number,
): SearchItem[] {
  return placed(
    Array.from({ length: count }, (_, index: number) => ({
      kind: "skeleton" as const,
      key: `skeleton:${section}:${String(index)}`,
      section,
    })),
  );
}

function note(
  key: string,
  text: string,
  options: r<{
    tone?: "info" | "error" | "footer";
    action?: NoteAction;
    busy?: true;
  }> = {},
): SearchItem {
  return {
    kind: "note",
    key,
    text,
    tone: options.tone ?? "info",
    ...(options.action === undefined ? {} : { action: options.action }),
    ...(options.busy === undefined ? {} : { busy: true }),
  };
}

function recentSection(view: r<SearchView>): SearchItem[] {
  const { recents } = view;
  if (recents.length === 0) return [];
  const shown = view.allRecents
    ? recents
    : recents.slice(0, RECENT_SEARCHES_SHOWN);
  const rows: Unplaced[] = shown.map((text: string) => ({
    kind: "recent",
    key: `recent:${text}`,
    text,
  }));
  if (shown.length < recents.length)
    rows.push({ kind: "showAllRecents", key: "recent:all" });
  return [
    { kind: "header", key: "header:recent", title: "Recent searches" },
    ...placed(rows),
  ];
}

/** Notes about messages that could not be searched or are still being indexed. */
function messageProblems(messages: r<MessagesFound>): SearchItem[] {
  const notes: SearchItem[] = [];
  if (messages.failed.length > 0)
    notes.push(
      note(
        "note:messages-failed",
        `${messages.failed.map(networkLabel).join(", ")} messages could not be searched.`,
        { tone: "error", action: "retry-messages" },
      ),
    );
  if (messages.indexing)
    notes.push(
      note(
        "note:indexing",
        "Older messages are still being added to search, so some matches may be missing.",
      ),
    );
  return notes;
}

/** What to say below the results, or in their place when there are none. */
function messageStatus(view: r<SearchView>, found: number): SearchItem[] {
  const { messages, state } = view;
  if (found === 0) {
    if (messages.searching || messages.loadingMore)
      return skeletonRows("messages", WAITING_ROWS);
    return !messages.hasMore && messages.failed.length === 0
      ? [note("note:messages-none", "No messages match.")]
      : [];
  }
  if (state.tab !== "messages") return [];
  if (messages.loadingMore)
    return [note("note:more", "Searching older messages…", { busy: true })];
  if (!messages.hasMore) return [];
  return [
    state.sort === "oldest"
      ? note(
          "note:more",
          `Showing the newest ${String(SEARCH_SORTED_ROWS_MAX)} matches, oldest first.`,
        )
      : note("note:more", "More results", { action: "load-more" }),
  ];
}

function messageNotes(view: r<SearchView>, found: number): SearchItem[] {
  return [...messageProblems(view.messages), ...messageStatus(view, found)];
}

function messageSection(view: r<SearchView>): SearchItem[] {
  const { state, messages } = view;
  const rows = sortRows(messages.rows, state.sort);
  const all = state.tab === "all";
  const shown = all ? rows.slice(0, SEARCH_ALL_MESSAGES) : rows;
  const cards: Unplaced[] = shown.map((row: r<SearchRow>) => ({
    kind: "message",
    key: `message:${row.key}`,
    row,
  }));
  if (all && (rows.length > shown.length || messages.hasMore))
    cards.push({ kind: "viewAll", key: "all:messages", section: "messages" });
  return [
    {
      kind: "header",
      key: "header:messages",
      title: view.inChat ? "Messages in this chat" : "Messages on this phone",
    },
    ...placed(cards),
    ...messageNotes(view, rows.length),
  ];
}

function memoryNotes(view: r<SearchView>, found: number): SearchItem[] {
  const { memories, state } = view;
  const notes: SearchItem[] = [];
  if (memories.unavailable !== null)
    return [note("note:memories-unavailable", memories.unavailable)];
  if (memories.failed)
    notes.push(
      note("note:memories-failed", "Some memories could not be read.", {
        tone: "error",
        action: "retry-memories",
      }),
    );
  if (found === 0 && memories.pending)
    notes.push(...skeletonRows("memories", WAITING_ROWS));
  else if (found === 0 && !memories.failed)
    notes.push(
      note(
        "note:memories-none",
        state.query === "" ? "No memories yet." : "No memories match.",
      ),
    );
  if (memories.partial)
    notes.push(
      note(
        "note:memories-partial",
        "Some shared memories could not be read just now, so some may be missing.",
      ),
    );
  if (state.tab === "memories" && found > 0) {
    if (memories.loadingMore)
      notes.push(
        note("note:memories-more", reading("more memories"), { busy: true }),
      );
    else if (memories.hasMore)
      notes.push(
        note("note:memories-more", "More memories", {
          action: "load-more-memories",
        }),
      );
  }
  if (found > 0)
    notes.push(
      note(
        "note:shared",
        "Shared memories never include other members' messages.",
        { tone: "footer" },
      ),
    );
  return notes;
}

function memorySection(view: r<SearchView>): SearchItem[] {
  const { state, memories } = view;
  const results = sortMemories(memories.results, state.sort);
  const all = state.tab === "all";
  const shown = all ? results.slice(0, SEARCH_ALL_MEMORIES) : results;
  const cards: Unplaced[] = shown.map((memory: r<MemoryResult>) => ({
    kind: "memory",
    key: `memory:${memory.owner.kind === "own" ? "own" : memory.owner.tenantId}:${memory.id}`,
    memory,
  }));
  if (all && results.length > shown.length)
    cards.push({ kind: "viewAll", key: "all:memories", section: "memories" });
  return [
    {
      kind: "header",
      key: "header:memories",
      title: state.query === "" ? "Newest memories" : "Memories",
    },
    ...placed(cards),
    ...memoryNotes(view, results.length),
  ];
}

/**
 * Before anything is searched, the Messages section is there with what it
 * searches (R3-30, "where's the Messages heading?"), so the page has the same
 * sections before and after a query.
 */
function idleMessages(view: r<SearchView>): SearchItem[] {
  return [
    {
      kind: "header",
      key: "header:messages",
      title: view.inChat ? "Messages in this chat" : "Messages on this phone",
    },
    note(
      "note:idle",
      view.inChat
        ? "Search the messages in this chat."
        : "Search the messages on this phone.",
    ),
  ];
}

/**
 * Search's list for what the person has typed and chosen: before
 * anything is searched, recent searches, the Messages heading with what it
 * searches, and the newest memories; after, the messages and memories that
 * match. The All scope shows a few of each with a
 * "View all…" row; Messages and Memories show their own in full.
 */
export function searchItems(view: r<SearchView>): readonly SearchItem[] {
  const { state } = view;
  if (state.query === "")
    return [
      ...(state.tab === "memories" ? [] : recentSection(view)),
      ...(state.tab === "memories" ? [] : idleMessages(view)),
      ...(state.tab === "messages" ? [] : memorySection(view)),
    ];
  return [
    ...(state.tab === "memories" ? [] : messageSection(view)),
    ...(state.tab === "messages" ? [] : memorySection(view)),
  ];
}
