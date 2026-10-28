import type { ReactElement } from "react";
import {
  ListScreen,
  type ChipBarProps,
  type EmptyStateProps,
  type ListStatusProps,
  type SearchFieldProps,
} from "../../../ui";
import { TRY_AGAIN } from "../../../lib";
import type { ChatList } from "../api";
import { listWaiting, rowKey, type ChatsRow } from "../held-rows";
import { ChatItem } from "./ChatItem";

/** The signed-in person, for the avatar that opens Settings. */
/** The signed-in person for the bar's avatar; an empty name while the account is still read (the kit draws the empty plate, never a glyph). */
export type ChatsAccount = { name: string };

/** Where the chats are in being read, and how to read more. */
type ChatsReading = {
  /** The first read as a wait with a budget (C131). */
  reading: ChatList["reading"];
  /** The connections are opening or a Space's chats are being checked: what the list holds is not decided yet. */
  settling: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  /** What an empty view says once nothing is being read. */
  empty: string;
  /** How many rows the list last had, for its placeholders when the phone has none to draw (a list never read has none: it fills the page). */
  skeletonRows?: number;
  /** Asks again for a first read that never answered. */
  onRetry: () => void;
  onLoadMore: () => void;
};

export type ChatsPageProps = {
  /** Null once known to be signed out: the bar shows a person symbol. */
  account: ChatsAccount | null;
  /** All, then each Space, with its unread count. */
  spaces: ChipBarProps["items"];
  /**
   * The Spaces and New Space are known, so they draw with All (C146). Until then the bar is All alone: New Space is the
   * last pill, and drawn before the Spaces it would slide right as they arrive. They come together, All never moves.
   */
  spacesKnown: boolean;
  selected: string;
  onSelect: (key: string) => void;
  onNewSpace: () => void;
  onSettings: () => void;
  onCompose: () => void;
  search: Omit<SearchFieldProps, "placement">;
  /** What search shows while it is active, in the chats' place. */
  results: ReactElement;
  /** Callouts above the chats. */
  notices: ReactElement;
  /** The phone's rows, or the first screen it kept from the last run until the read answers. */
  rows: readonly r<ChatsRow>[];
  now: number;
  list: ChatsReading;
  /** No chat app is linked: the empty list offers to link one. */
  onLink?: () => void;
  onOpen: (row: r<ChatsRow>) => void;
  onScrollingChange: (scrolling: boolean) => void;
};

/** What the rows will be like while they are read: the chat row's placeholders, as many as the list last had (OWN-6). */
const CHAT_ROWS = {
  density: "chat",
  leading: "avatar",
  subtitle: true,
  time: true,
  label: "Loading chats",
} as const;

/** What it says when the first read is past its budget; the person can ask again. */
const OVERDUE =
  "Reading your chats from this phone is taking longer than it should.";

/** Whether the list's content is still being decided: placeholder rows then, the empty state only once the answer is empty. */
function waiting(props: r<ChatsPageProps>): boolean {
  return listWaiting(props.list, props.rows.length);
}

/**
 * The list's state in place of its rows: past its budget with Try again, or empty, with the way to link a chat app
 * when none is linked. While chats are being read it is placeholder rows instead (`CHAT_ROWS`), never a line of words
 * the rows would replace.
 */
function emptyOf(props: r<ChatsPageProps>): EmptyStateProps {
  const { list } = props;
  if (list.reading === "overdue")
    return {
      state: "failed",
      title: OVERDUE,
      action: { label: TRY_AGAIN, onPress: list.onRetry },
    };
  return {
    icon: "chats",
    title: list.empty,
    ...(props.onLink === undefined
      ? {}
      : { action: { label: "Link a chat app", onPress: props.onLink } }),
  };
}

/** The list's end: reading the next page, or a button that reads it for assistive technology (scrolling reads it too). */
function statusOf(props: r<ChatsPageProps>): ListStatusProps | undefined {
  const { list } = props;
  if (props.rows.length === 0) return undefined;
  if (list.loadingMore)
    return { state: "loading", label: "Loading more chats…" };
  if (!list.hasMore || list.reading !== null) return undefined;
  return { state: "more", label: "More chats", onMore: list.onLoadMore };
}

/**
 * The Chats page (ui.md 3.1, 3.12): the person's avatar (Settings) and
 * Compose in the bar, the large title, search under it and the Spaces as
 * pills with New Space last (§0 R-6, R-7), then the chats, newest first, read
 * page by page. iOS draws it on the plain page; Android keeps the header on
 * the page tone over the chats' rounded container. Swiping the chats
 * sideways moves between Spaces; while search is active its results take
 * the chats' place.
 */
export function ChatsPage(props: r<ChatsPageProps>) {
  const { list } = props;
  const status = statusOf(props);
  return (
    <ListScreen
      header={{
        title: "Chats",
        actions: {
          // The person's avatar from the first frame: an empty plate while the account is unread (the kit's bar avatar), never the bare glyph.
          leading: {
            label: "Settings",
            avatar: props.account ?? { name: "" },
            onPress: props.onSettings,
          },
          trailing: [
            { label: "Compose", icon: "compose", onPress: props.onCompose },
          ],
        },
        search: props.search,
        filters: {
          items: props.spacesKnown ? props.spaces : props.spaces.slice(0, 1),
          selected: props.selected,
          onChange: props.onSelect,
          ...(props.spacesKnown
            ? { add: { label: "New Space", onPress: props.onNewSpace } }
            : {}),
          accessibilityLabel: "Spaces",
        },
      }}
      before={props.notices}
      searchResults={props.results}
      items={props.rows}
      keyOf={rowKey}
      renderItem={(row: r<ChatsRow>) => (
        <ChatItem row={row} now={props.now} onOpen={props.onOpen} />
      )}
      {...(waiting(props)
        ? {
            skeleton: {
              ...CHAT_ROWS,
              ...(list.skeletonRows === undefined
                ? {}
                : { rows: list.skeletonRows }),
            },
          }
        : { empty: emptyOf(props) })}
      {...(status === undefined ? {} : { status })}
      {...(list.hasMore && !list.loadingMore
        ? { onEndReached: list.onLoadMore }
        : {})}
      onScrollingChange={props.onScrollingChange}
    />
  );
}
