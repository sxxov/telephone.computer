import { FlashList } from "@shopify/flash-list";
import type { ReactElement, ReactNode } from "react";
import { Pressable, View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Icon } from "../../../ui/components/Icon";
import {
  PlainRow,
  ROW_GAP,
  RowDivider,
  type DividerInset,
} from "../../../ui/components/PlainRow";
import { pressFeedback } from "../../../ui/components/press";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { MemoryResultRow } from "../../memories/components/MemoryResultRow";
import type { MemoryResult } from "../../memories/results";
import type { NoteAction, SearchItem } from "../items";
import type { SearchRow } from "../merge";
import { MessageResultRow } from "./MessageResultRow";

export type SearchListProps = {
  items: readonly SearchItem[];
  /** Above the first row: the scope and sort controls. */
  header: ReactElement;
  /** The words searched for, marked in message snippets. */
  query: string;
  now: number;
  /** Room under the last row for the home indicator. */
  bottomInset: number;
  onRestore: (text: string) => void;
  onShowAllRecents: () => void;
  onOpenMessage: (row: r<SearchRow>) => void;
  onOpenSources: (memory: r<MemoryResult>) => void;
  onViewAll: (section: "messages" | "memories") => void;
  onNote: (action: NoteAction) => void;
  /** Reads the next page of messages as the list scrolls; undefined when there is none to read. */
  onEndReached: (() => void) | undefined;
};

function Note(
  props: r<{
    item: Extract<SearchItem, { kind: "note" }>;
    onNote: (action: NoteAction) => void;
  }>,
) {
  const theme = useTheme();
  const { item } = props;
  if (item.busy === true)
    return (
      <View
        style={{
          paddingVertical: theme.space.lg,
          paddingHorizontal: theme.space.lg,
        }}
      >
        <ActivityLabel role="caption" label={item.text} />
      </View>
    );
  const body = (
    <Text
      role={item.tone === "footer" ? "caption" : "callout"}
      color={item.tone === "error" ? "failure" : "mutedForeground"}
    >
      {item.text}
    </Text>
  );
  const box = {
    paddingHorizontal: theme.space.lg + theme.space.xs,
    paddingVertical: theme.space.sm,
  };
  const action = item.action;
  if (action === undefined) return <View style={box}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => props.onNote(action)}
      {...pressFeedback(
        theme,
        { ...box, minHeight: theme.size.hit, justifyContent: "center" },
        { row: true },
      )}
    >
      {body}
    </Pressable>
  );
}

/**
 * A row of the results with its divider: on iOS a hairline under it unless it
 * ends its section, on Android the space that sets rows apart.
 */
function Listed(
  props: r<{
    last: boolean;
    inset: DividerInset;
    children: ReactNode;
  }>,
) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View style={ios || props.last ? undefined : { marginBottom: ROW_GAP }}>
      {props.children}
      {ios && !props.last && <RowDivider inset={props.inset} />}
    </View>
  );
}

function Row(
  props: r<{ list: SearchListProps; item: SearchItem; index: number }>,
) {
  const theme = useTheme();
  const { list, item } = props;
  switch (item.kind) {
    case "header":
      return (
        <View style={{ paddingHorizontal: theme.space.lg }}>
          <SectionHeader
            title={item.title}
            layout={props.index === 0 ? { marginTop: 0 } : undefined}
            {...(item.icon === undefined ? {} : { icon: item.icon })}
          />
        </View>
      );
    case "recent":
      return (
        <Listed last={item.last} inset="icon">
          <PlainRow
            title={item.text}
            leading={<Icon name="clock" size={20} color="mutedForeground" />}
            onPress={() => list.onRestore(item.text)}
          />
        </Listed>
      );
    case "showAllRecents":
      return (
        <Listed last={item.last} inset="none">
          <PlainRow
            title="View all recent searches…"
            tinted
            chevron
            onPress={list.onShowAllRecents}
          />
        </Listed>
      );
    case "message":
      return (
        <Listed last={item.last} inset="app">
          <MessageResultRow
            row={item.row}
            query={list.query}
            now={list.now}
            onOpen={list.onOpenMessage}
          />
        </Listed>
      );
    case "memory":
      return (
        <Listed last={item.last} inset="none">
          <MemoryResultRow
            memory={item.memory}
            now={list.now}
            onOpenSources={list.onOpenSources}
          />
        </Listed>
      );
    case "viewAll":
      return (
        <Listed last={item.last} inset="none">
          <PlainRow
            title={
              item.section === "messages"
                ? "View all messages…"
                : "View all memories…"
            }
            tinted
            chevron
            onPress={() => list.onViewAll(item.section)}
          />
        </Listed>
      );
    case "note":
      return <Note item={item} onNote={list.onNote} />;
  }
}

/**
 * Search's results under the native search bar: the scope and sort controls,
 * then sections of rows (recent searches, messages, memories) with
 * their notes, virtualized, read page by page as the list scrolls. The rows
 * are the plain list the chat list is (full width, a divider on iOS, space on
 * Android). On iOS the list starts below the bar and scrolls under it (the
 * automatic content inset).
 */
export function SearchList(props: r<SearchListProps>) {
  const theme = useTheme();
  return (
    <FlashList
      data={props.items}
      keyExtractor={(item: r<SearchItem>) => item.key}
      getItemType={(item: r<SearchItem>) => item.kind}
      renderItem={({ item, index }: r<{ item: SearchItem; index: number }>) => (
        <Row list={props} item={item} index={index} />
      )}
      ListHeaderComponent={
        <View style={{ paddingHorizontal: theme.space.lg }}>
          {props.header}
        </View>
      }
      onEndReached={props.onEndReached}
      onEndReachedThreshold={0.5}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{
        paddingTop: theme.space.lg,
        paddingBottom: theme.space.xxxl + props.bottomInset,
      }}
    />
  );
}
