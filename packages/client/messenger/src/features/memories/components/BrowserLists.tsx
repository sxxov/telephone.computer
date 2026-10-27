import { useState } from "react";
import { reading, TRY_AGAIN } from "../../../lib";
import {
  Callout,
  ListScreen,
  MemoryRow,
  Row,
  type EmptyStateProps,
  type ListStatusProps,
} from "../../../ui";
import type { BrowserList } from "../api";
import {
  historyItems,
  memoryKey,
  rowsOf,
  type AssignmentItem,
  type HistoryItem,
  type ListPlace,
} from "../browse";
import type { MemoryRow as MemoryRowData } from "../history";

/** A browser list's empty state: the spinner while it reads, Try again when it failed, else why it is empty. */
function emptyOf<T>(
  list: r<BrowserList<T>>,
  place: r<ListPlace>,
): EmptyStateProps {
  if (place.state === "failed")
    return {
      state: "failed",
      title: place.title,
      action: { label: TRY_AGAIN, onPress: list.retry },
    };
  if (place.state === "loading")
    return { state: "loading", title: place.title };
  return { icon: "memory", title: place.title };
}

/** A browser list's end: reading the next page. */
function statusOf<T>(
  list: r<BrowserList<T>>,
  label: string,
): ListStatusProps | undefined {
  return list.loadingMore ? { state: "loading", label } : undefined;
}

/**
 * The chats members share with a paid group (C17), a page at a time: one
 * group of rows on the page, each a member's chat or all their chats with the
 * day it was shared, opening that chat's memories.
 */
export function SharedChatsList(
  props: r<{
    list: BrowserList<unknown>;
    items: readonly AssignmentItem[];
    place: ListPlace;
    onOpen: (item: r<AssignmentItem>) => void;
  }>,
) {
  const { list } = props;
  const status = statusOf(list, reading("more shared chats"));
  return (
    <ListScreen
      header={{ title: "Shared Memories", display: "inline" }}
      surface="page"
      before={
        <Callout
          body="Memories members share with this group, by the chat they come from. The chats themselves stay on their owners' phones."
          layout={{ margin: { horizontal: "screenMargin", bottom: "section" } }}
        />
      }
      items={props.items}
      keyOf={(item: r<AssignmentItem>) => item.key}
      renderItem={(item: r<AssignmentItem>) => (
        <Row
          density="setting"
          title={item.title}
          subtitle={item.subtitle}
          trailing={{ kind: "chevron" }}
          segment={item.segment}
          onPress={() => props.onOpen(item)}
        />
      )}
      empty={emptyOf(list, props.place)}
      {...(status === undefined ? {} : { status })}
      {...(list.hasMore ? { onEndReached: list.loadMore } : {})}
    />
  );
}

/** One item of the history: the memory row, or a link to the memory that replaced it. */
function HistoryRow(
  props: r<{ item: HistoryItem; onShow: (id: string) => void }>,
) {
  const { item } = props;
  if (item.kind === "replacement")
    return (
      <Row
        density="setting"
        title={item.title}
        leading={{ kind: "icon", icon: "replacedBy" }}
        segment={item.segment}
        onPress={() => props.onShow(item.id)}
      />
    );
  return (
    <MemoryRow
      text={item.text}
      source={{ title: item.date }}
      {...(item.replacedBy === undefined
        ? {}
        : { replacedBy: item.replacedBy })}
      {...(item.invalid === undefined ? {} : { invalid: item.invalid })}
      segment={item.segment}
    />
  );
}

/**
 * One shared chat's memories newest first, with their history (C31), a page
 * at a time: a replaced memory is struck through with a link to each memory
 * that replaced it, which brings that memory into view (reading on to it
 * when it is not read yet); an invalidated one says why.
 */
export function MemoryHistoryList(
  props: r<{
    memories: BrowserList<MemoryRowData>;
    now: number;
    place: ListPlace;
  }>,
) {
  const { memories } = props;
  const rows = rowsOf(memories.list);
  const [reveal, setReveal] = useState<{ key: string } | undefined>();
  const show = (id: string) => {
    if (rows.some((row: r<MemoryRowData>) => row.id === id))
      setReveal({ key: memoryKey(id) });
    else memories.loadMore();
  };
  const status = statusOf(memories, reading("older memories"));
  return (
    <ListScreen
      header={{ title: "Shared chat", display: "inline" }}
      surface="page"
      items={historyItems(rows, props.now)}
      keyOf={(item: r<HistoryItem>) => item.key}
      renderItem={(item: r<HistoryItem>) => (
        <HistoryRow item={item} onShow={show} />
      )}
      empty={emptyOf(memories, props.place)}
      {...(status === undefined ? {} : { status })}
      {...(memories.hasMore ? { onEndReached: memories.loadMore } : {})}
      {...(reveal === undefined ? {} : { reveal })}
    />
  );
}
