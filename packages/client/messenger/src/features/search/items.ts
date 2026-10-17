import type { SourceNetwork } from "@common/contracts/source";
import {
  RECENT_SEARCHES_SHOWN,
  SEARCH_ALL_MEMORIES,
  SEARCH_ALL_MESSAGES,
  SEARCH_SORTED_ROWS_MAX,
} from "../../limits";
import type { IconName } from "../../ui/icons";
import type { CardRowPosition } from "../../ui/components/cardRowPosition";
import { networkLabel } from "../chats/format";
import type { MemoryResult } from "../memories/results";
import type { SearchRow } from "./merge";
import { sortMemories, sortRows } from "./results";
import type { SearchState } from "./state";

/** What tapping a note does. */
export type NoteAction =
  "load-more" | "load-more-memories" | "retry-messages" | "retry-memories";

/** One row of the Search list, in the order it is drawn. */
export type SearchItem =
  | {
      kind: "header";
      key: string;
      title: string;
      icon?: IconName;
    }
  | { kind: "recent"; key: string; text: string; position: CardRowPosition }
  | { kind: "showAllRecents"; key: string; position: CardRowPosition }
  | {
      kind: "message";
      key: string;
      row: r<SearchRow>;
      position: CardRowPosition;
    }
  | {
      kind: "memory";
      key: string;
      memory: r<MemoryResult>;
      position: CardRowPosition;
    }
  | {
      kind: "viewAll";
      key: string;
      section: "messages" | "memories";
      position: CardRowPosition;
    }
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

type CardItem = Extract<SearchItem, { position: CardRowPosition }>;
type Unplaced = CardItem extends infer Item
  ? Item extends CardItem
    ? Omit<Item, "position">
    : never
  : never;

/** Rows of one card, each told where it sits in the card. */
function card(rows: readonly r<Unplaced>[]): CardItem[] {
  const last = rows.length - 1;
  return rows.map(
    (row: r<Unplaced>, index: number) =>
      ({
        ...row,
        position:
          last === 0
            ? "only"
            : index === 0
              ? "first"
              : index === last
                ? "last"
                : "middle",
      }) as CardItem,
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
    ...card(rows),
  ];
}

/** Notes about messages that could not be searched or are still being indexed. */
function messageProblems(messages: r<MessagesFound>): SearchItem[] {
  const notes: SearchItem[] = [];
  if (messages.failed.length > 0)
    notes.push(
      note(
        "note:messages-failed",
        `${messages.failed.map(networkLabel).join(", ")} messages could not be searched. Try again`,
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
      return [note("note:messages-searching", "Searching…", { busy: true })];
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
    ...card(cards),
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
      note(
        "note:memories-failed",
        "Some memories could not be read. Try again",
        { tone: "error", action: "retry-memories" },
      ),
    );
  if (found === 0 && memories.pending)
    notes.push(
      note(
        "note:memories-pending",
        state.query === "" ? "Reading memories…" : "Searching memories…",
        { busy: true },
      ),
    );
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
        note("note:memories-more", "Reading more memories…", { busy: true }),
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
      icon: "memory",
    },
    ...card(cards),
    ...memoryNotes(view, results.length),
  ];
}

/**
 * Search's list for what the person has typed and chosen: before
 * anything is searched, recent searches and the newest memories; after, the
 * messages and memories that match. The All scope shows a few of each with a
 * "View all…" row; Messages and Memories show their own in full.
 */
export function searchItems(view: r<SearchView>): readonly SearchItem[] {
  const { state } = view;
  if (state.query === "") {
    const recents = recentSection(view);
    return [
      ...(state.tab === "memories" ? [] : recents),
      ...(state.tab === "messages" && recents.length === 0
        ? [
            note(
              "note:idle",
              view.inChat
                ? "Search the messages in this chat."
                : "Search the messages on this phone.",
            ),
          ]
        : []),
      ...(state.tab === "messages" ? [] : memorySection(view)),
    ];
  }
  return [
    ...(state.tab === "memories" ? [] : messageSection(view)),
    ...(state.tab === "messages" ? [] : memorySection(view)),
  ];
}
