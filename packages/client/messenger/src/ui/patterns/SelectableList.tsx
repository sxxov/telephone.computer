import { FlashList } from "@shopify/flash-list";
import { useMemo, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope, useActionAreaInset } from "../controls/actionInset";
import { SearchField, type SearchFieldProps } from "../fields/SearchField";
import { ListStatus, type ListStatusProps } from "../lists/ListStatus";
import { Row } from "../lists/Row";
import { Text } from "../primitives/Text";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";
import {
  entriesOf,
  headerIndices,
  nextPicks,
  type Entry,
  type SelectableItem,
} from "./selection";
import { SelectedStrip } from "./SelectedStrip";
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
  /** What the list is doing: in the rows' place when there are none (reading, no match), else at its end. */
  status?: ListStatusProps;
  /** The end of the list came into view: read the next page. */
  onEndReached?: () => void;
  action?: ActionAreaProps;
};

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
      {multi ? (
        <SelectedStrip
          items={props.strip}
          onRemove={props.onRemove}
          {...(props.stripPlaceholder === undefined
            ? {}
            : { placeholder: props.stripPlaceholder })}
        />
      ) : null}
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

/** The scrolling part: Select All, then the rows under their group headers, then what the list is doing. */
function List(
  props: r<SelectableListProps & { onToggle: (key: string) => void }>,
) {
  const theme = useTheme();
  const area = useActionAreaInset();
  // Without a bottom action the list still ends clear of the home indicator or the navigation bar.
  const inset = Math.max(area, useSafeAreaInsets().bottom);
  // Android's sticky headers read the list's layouts, which exist only after its first layout (see ChooserList).
  const [loaded, setLoaded] = useState(false);
  const entries = useMemo(() => entriesOf(props.items), [props.items]);
  const picked = new Set(props.selected);
  const kind = props.max === 1 ? "single" : "multi";
  const full = props.max !== undefined && props.selected.length >= props.max;
  const sticky = theme.platform === "android" && loaded;
  // The rows redraw when the picks or the list's being off change.
  const redraw = useMemo(
    () => ({ selected: props.selected, disabled: props.disabled }),
    [props.selected, props.disabled],
  );
  return (
    <FlashList
      data={entries}
      extraData={redraw}
      keyExtractor={(entry: r<Entry>) => entry.key}
      getItemType={(entry: r<Entry>) => entry.kind}
      renderItem={({ item }: r<{ item: Entry }>) =>
        item.kind === "header" ? (
          <GroupHeader title={item.title} />
        ) : (
          <Row
            density="contact"
            title={item.item.name}
            {...(item.item.subtitle === undefined
              ? {}
              : { subtitle: item.item.subtitle })}
            leading={{
              kind: "avatar",
              name: item.item.name,
              ...(item.item.seed === undefined ? {} : { seed: item.item.seed }),
              ...(item.item.photo === undefined
                ? {}
                : { photo: item.item.photo }),
              ...(item.item.badge === undefined
                ? {}
                : { badge: item.item.badge }),
              ...(item.item.kind === "group" ? { group: true } : {}),
            }}
            selection={{ kind, selected: picked.has(item.item.key) }}
            segment={item.segment}
            disabled={
              props.disabled === true ||
              (full && kind === "multi" && !picked.has(item.item.key))
            }
            onPress={() => props.onToggle(item.item.key)}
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
 * taken out.
 */
export function SelectableList(props: r<SelectableListProps>) {
  const toggle = (key: string) =>
    props.onChange(nextPicks(props.selected, key, props.max));
  const byKey = new Map(
    props.items.map((item: r<SelectableItem>) => [item.key, item]),
  );
  const strip = props.selected.flatMap((key: string) => {
    const item = byKey.get(key);
    return item === undefined ? [] : [item];
  });
  return (
    <ActionAreaScope>
      <View style={{ flex: 1 }}>
        <Top {...props} strip={strip} onRemove={toggle} />
        <View style={{ flex: 1 }}>
          <List {...props} onToggle={toggle} />
        </View>
        {props.action === undefined ? null : <ActionArea {...props.action} />}
      </View>
    </ActionAreaScope>
  );
}
