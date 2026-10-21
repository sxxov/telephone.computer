import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useMemo, useRef, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope, useActionAreaInset } from "../controls/actionInset";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { SearchField, type SearchFieldProps } from "../fields/SearchField";
import { LetterIndex } from "../lists/LetterIndex";
import { ListStatus, type ListStatusProps } from "../lists/ListStatus";
import { Row } from "../lists/Row";
import { Text } from "../primitives/Text";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";
import {
  entriesOf,
  headerIndices,
  jumpIndex,
  nextPicks,
  type Entry,
  type SelectableItem,
} from "./selection";
import { SelectedStrip, StripRoom } from "./SelectedStrip";
import { GroupHeader, SelectAllRow, type SelectAll } from "./parts/selectable";

export type SelectableListProps = {
  /** The step's title. */
  title?: string;
  /** Help under the picked strip, with room under it before the search (R3-43). */
  help?: string;
  /** The items in the order the list shows them; items with the same `group` sit under one header (a letter). */
  items: readonly SelectableItem[];
  /** The keys picked, in the order they were picked. */
  selected: readonly string[];
  /**
   * The picked items themselves, when the list's items may not hold them all
   * (a search narrows the list, or the list is still being read): the strip
   * draws these. Without it the strip finds each pick among the items.
   */
  picked?: readonly SelectableItem[];
  onChange: (selected: readonly string[]) => void;
  /** The most that can be picked; 1 makes each row a single choice and drops the strip. */
  max?: number;
  /** No row can be picked yet (what the picks are for is not ready): every row is off. */
  disabled?: boolean;
  search?: Omit<SearchFieldProps, "placement">;
  /** "Select all chats": its own choice, which can mean more than the rows loaded (chats linked later). */
  selectAll?: SelectAll;
  /** What the strip says while nothing is picked; it keeps its height. */
  stripPlaceholder?: string;
  /**
   * In a flow, what the strip's place says while nothing is picked, as a
   * callout (§0 R-10, R3-41): "Pick at least one to continue". It takes the
   * placeholder's place and the strip's room.
   */
  callout?: CalloutProps;
  /**
   * The A–Z index (`LetterIndex`) in its own column beside the list, so no
   * row's mark sits under it: a letter jumps to the first group at or after
   * it. For a long list grouped by first letter (Choose Chats).
   */
  index?: readonly string[];
  /** What the list is doing: in the rows' place when there are none (reading, no match), else at its end. */
  status?: ListStatusProps;
  /** The end of the list came into view: read the next page. */
  onEndReached?: () => void;
  action?: ActionAreaProps;
};

/** The picks, or while there are none the callout (in the strip's room) or the placeholder. */
function Strip(
  props: r<
    SelectableListProps & {
      strip: SelectableListProps["items"];
      onRemove: (key: string) => void;
    }
  >,
) {
  if (props.strip.length === 0 && props.callout !== undefined)
    return (
      <StripRoom>
        <Callout {...props.callout} />
      </StripRoom>
    );
  return (
    <SelectedStrip
      items={props.strip}
      onRemove={props.onRemove}
      {...(props.stripPlaceholder === undefined
        ? {}
        : { placeholder: props.stripPlaceholder })}
    />
  );
}

/** Everything above the list, pinned: the title, the picked strip, the help and the search (§0 R-6). */
function Top(
  props: r<
    SelectableListProps & {
      strip: SelectableListProps["items"];
      onRemove: (key: string) => void;
    }
  >,
) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margins = screenMargin(theme.layout.screenMargins, width);
  const multi = props.max !== 1;
  return (
    <View style={{ gap: theme.layout.item, paddingBottom: theme.layout.item }}>
      {props.title === undefined ? null : (
        <View style={{ paddingHorizontal: margins.title }}>
          <Text textStyle="screenTitle" heading>
            {props.title}
          </Text>
        </View>
      )}
      {multi ? <Strip {...props} /> : null}
      {props.help === undefined ? null : (
        <View
          style={{
            paddingHorizontal: margins.list,
            paddingBottom: theme.spacing[2],
          }}
        >
          <Text textStyle="supporting" tone="secondary">
            {props.help}
          </Text>
        </View>
      )}
      {props.search === undefined ? null : (
        <View style={{ paddingHorizontal: margins.list }}>
          <SearchField {...props.search} placement="inPicker" />
        </View>
      )}
    </View>
  );
}

/**
 * One item's row with its mark. It is off while the whole list is, or, for a
 * multiple choice past `max`, until a pick is taken out.
 */
function ItemRow(
  props: r<{
    entry: Extract<Entry, { kind: "row" }>;
    kind: "single" | "multi";
    picked: boolean;
    off: boolean;
    onToggle: (key: string) => void;
  }>,
) {
  const { item, segment } = props.entry;
  return (
    <Row
      density="contact"
      title={item.name}
      {...(item.subtitle === undefined ? {} : { subtitle: item.subtitle })}
      leading={{
        kind: "avatar",
        name: item.name,
        ...(item.seed === undefined ? {} : { seed: item.seed }),
        ...(item.photo === undefined ? {} : { photo: item.photo }),
        ...(item.badge === undefined ? {} : { badge: item.badge }),
        ...(item.kind === "group" ? { group: true } : {}),
      }}
      selection={{ kind: props.kind, selected: props.picked }}
      segment={segment}
      disabled={props.off}
      onPress={() => props.onToggle(item.key)}
    />
  );
}

/** Whether an item's row is off: the whole list is, the item is, or a multiple choice is full and the item is not one of its picks. */
function isOff(
  list: r<SelectableListProps>,
  item: r<SelectableItem>,
  picked: boolean,
): boolean {
  const full = list.max !== undefined && list.selected.length >= list.max;
  return (
    list.disabled === true ||
    item.disabled === true ||
    (full && list.max !== 1 && !picked)
  );
}

/** The scrolling part: Select All, then the rows under their group headers, then what the list is doing. */
function List(
  props: r<SelectableListProps & { onToggle: (key: string) => void }>,
) {
  const theme = useTheme();
  const area = useActionAreaInset();
  // Without a bottom action the list still ends clear of the home indicator or the navigation bar.
  const inset = Math.max(area, useSafeAreaInsets().bottom);
  // Android's sticky headers read the list's layouts (FlashList's StickyHeaders), which exist only after its first
  // layout: asked for them on its first frame it throws "not enough layouts", so they start with the first layout.
  const [loaded, setLoaded] = useState(false);
  const entries = useMemo(() => entriesOf(props.items), [props.items]);
  const picked = new Set(props.selected);
  const kind = props.max === 1 ? "single" : "multi";
  const sticky = theme.platform === "android" && loaded;
  // The rows redraw when the picks or the list's being off change.
  const redraw = useMemo(
    () => ({ selected: props.selected, disabled: props.disabled }),
    [props.selected, props.disabled],
  );
  const listRef = useRef<FlashListRef<Entry>>(null);
  const jump = (letter: string) => {
    const index = jumpIndex(entries, letter);
    if (index !== null)
      void listRef.current?.scrollToIndex({ index, animated: false });
  };
  const list = (
    <FlashList
      ref={listRef}
      data={entries}
      extraData={redraw}
      keyExtractor={(entry: r<Entry>) => entry.key}
      getItemType={(entry: r<Entry>) => entry.kind}
      renderItem={({ item }: r<{ item: Entry }>) =>
        item.kind === "header" ? (
          <GroupHeader title={item.title} />
        ) : (
          <ItemRow
            entry={item}
            kind={kind}
            picked={picked.has(item.item.key)}
            off={isOff(props, item.item, picked.has(item.item.key))}
            onToggle={props.onToggle}
          />
        )
      }
      {...(sticky ? { stickyHeaderIndices: headerIndices(entries) } : {})}
      onLoad={() => setLoaded(true)}
      {...(props.onEndReached === undefined
        ? {}
        : { onEndReached: props.onEndReached })}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{
        paddingBottom: inset + theme.layout.section,
      }}
      ListHeaderComponent={
        props.selectAll === undefined || props.max === 1 ? null : (
          <SelectAllRow {...props.selectAll} />
        )
      }
      ListEmptyComponent={
        props.status === undefined ? null : <ListStatus {...props.status} />
      }
      ListFooterComponent={
        props.status === undefined || props.items.length === 0 ? null : (
          <ListStatus {...props.status} />
        )
      }
    />
  );
  if (props.index === undefined || props.items.length === 0) return list;
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ flex: 1 }}>{list}</View>
      <View style={{ justifyContent: "center" }}>
        <LetterIndex letters={props.index} onChange={jump} />
      </View>
    </View>
  );
}

/**
 * Picking chats or people (Choose Chats, Forward, a Space's shared chats), in
 * one order on both platforms (§0 R-6, R-12): the step's title; the picked
 * strip, pinned outside the list so it never scrolls away (R3-42); the help
 * under it with room before the search (R3-43); the search field (R3-19);
 * then the list, which alone scrolls: Select All, the rows under their group
 * headers, each with its mark (§0 R-5: a radio when `max` is 1, else a round
 * check on iOS and a checkbox on Android), and what the list is doing; the
 * bottom action floats over its end. Rows past `max` are off until a pick is
 * taken out. In a flow, a callout takes the empty strip's place, and a long
 * list grouped by letter has the A–Z index in a column of its own.
 */
export function SelectableList(props: r<SelectableListProps>) {
  const toggle = (key: string) =>
    props.onChange(nextPicks(props.selected, key, props.max));
  const byKey = new Map(
    (props.picked ?? props.items).map((item: r<SelectableItem>) => [
      item.key,
      item,
    ]),
  );
  const strip = props.selected.flatMap((key: string) => {
    const item = byKey.get(key);
    return item === undefined ? [] : [item];
  });
  const page = (
    <View style={{ flex: 1 }}>
      <Top {...props} strip={strip} onRemove={toggle} />
      <View style={{ flex: 1 }}>
        <List {...props} onToggle={toggle} />
      </View>
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </View>
  );
  // Without an action of its own it is part of a page (FlowPage) whose action area's scope it reads.
  return props.action === undefined ? (
    page
  ) : (
    <ActionAreaScope>{page}</ActionAreaScope>
  );
}
