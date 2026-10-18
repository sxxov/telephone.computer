import { FlashList } from "@shopify/flash-list";
import type { ReactElement } from "react";
import { Pressable, View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Icon } from "../../../ui/components/Icon";
import { PlainRow } from "../../../ui/components/PlainRow";
import { pressFeedback } from "../../../ui/components/press";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import { Text } from "../../../ui/components/Text";
import type { Theme } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";
import { MemoryResultRow } from "../../memories/components/MemoryResultRow";
import type { MemoryResult } from "../../memories/results";
import type { NoteAction, SearchItem } from "../items";
import type { SearchRow } from "../merge";
import { MessageResultRow } from "./MessageResultRow";
import { ResultSegment } from "./ResultSegment";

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

/**
 * How far headers and notes sit in from the screen's edge, so their words line
 * up with the rows' text inside a group (the group's margin, then the row's own
 * padding).
 */
function textInset(theme: r<Pick<Theme, "space">>): number {
  return theme.space.lg * 2;
}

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
          paddingHorizontal: textInset(theme),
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
    paddingHorizontal: textInset(theme),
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
 * A section's header, its title lined up with the rows' text inside the group
 * (the kit's header pads its title by 4 on iOS and 16 on Android; the rest of
 * the inset is here). The first sits at the top of the list.
 */
function Header(props: r<{ title: string; first: boolean }>) {
  const theme = useTheme();
  const own = theme.platform === "ios" ? theme.space.xs : theme.space.lg;
  return (
    <View style={{ paddingHorizontal: textInset(theme) - own }}>
      <SectionHeader
        title={props.title}
        layout={props.first ? { marginTop: 0 } : undefined}
      />
    </View>
  );
}

function Row(
  props: r<{ list: SearchListProps; item: SearchItem; index: number }>,
) {
  const { list, item } = props;
  switch (item.kind) {
    case "header":
      return <Header title={item.title} first={props.index === 0} />;
    case "recent":
      return (
        <ResultSegment first={item.first} last={item.last} inset="icon">
          <PlainRow
            title={item.text}
            leading={<Icon name="clock" size={20} color="mutedForeground" />}
            onPress={() => list.onRestore(item.text)}
          />
        </ResultSegment>
      );
    case "showAllRecents":
      return (
        <ResultSegment first={item.first} last={item.last} inset="none">
          <PlainRow
            title="View all recent searches…"
            tinted
            chevron
            onPress={list.onShowAllRecents}
          />
        </ResultSegment>
      );
    case "message":
      return (
        <ResultSegment first={item.first} last={item.last} inset="app">
          <MessageResultRow
            row={item.row}
            query={list.query}
            now={list.now}
            onOpen={list.onOpenMessage}
          />
        </ResultSegment>
      );
    case "memory":
      return (
        <ResultSegment first={item.first} last={item.last} inset="none">
          <MemoryResultRow
            memory={item.memory}
            now={list.now}
            onOpenSources={list.onOpenSources}
          />
        </ResultSegment>
      );
    case "viewAll":
      return (
        <ResultSegment first={item.first} last={item.last} inset="none">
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
        </ResultSegment>
      );
    case "note":
      return <Note item={item} onNote={list.onNote} />;
  }
}

/**
 * Search's results under the native search bar: the scope and sort controls,
 * then one headed group per section (recent searches, messages, memories),
 * each with its notes under it, virtualized and read page by page as the list
 * scrolls. Each group is the platform's grouped list (an inset grouped card on
 * iOS, Material's segmented list on Android), with the header and notes lined
 * up with the rows' text. On iOS the list starts below the bar and scrolls
 * under it (the automatic content inset).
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
