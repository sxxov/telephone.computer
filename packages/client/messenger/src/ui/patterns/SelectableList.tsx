import { FlashList, type FlashListRef } from "@shopify/flash-list";
import {
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Animated,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope, useActionAreaInset } from "../controls/actionInset";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { SearchField, type SearchFieldProps } from "../fields/SearchField";
import type { PhotoRead } from "../identity/Avatar";
import { LetterIndex } from "../lists/LetterIndex";
import { IndexRoomContext } from "../lists/native/LetterStrip";
import { ListStatus, type ListStatusProps } from "../lists/ListStatus";
import { Row } from "../lists/Row";
import { Text } from "../primitives/Text";
import { labelMain } from "../../lib/names";
import { screenMargin } from "../theme/layout";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import {
  entriesOf,
  headerIndices,
  jumpIndex,
  nextPicks,
  scrolledShare,
  shareIndex,
  shareLetter,
  type Entry,
  type SelectableItem,
} from "./selection";
import { SelectedStrip, StripRoom } from "./SelectedStrip";
import { FastScroller } from "./parts/fastScroller";
import { GroupHeader, SelectAllRow, type SelectAll } from "./parts/selectable";
import { TopFaded } from "./parts/topFade";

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
   * In a flow, an explanation as a callout (§0 R-10, R3-41). While nothing is
   * picked it takes the placeholder's place and the strip's room; once
   * something is picked it stays, under the strip (AD4-16).
   */
  callout?: CalloutProps;
  /**
   * The A–Z index (`LetterIndex`) in the list's right margin on iOS, above the
   * bottom action: a letter jumps to the first group at or after it. For a
   * long list grouped by first letter (Choose Chats). Android has its sticky
   * letter headers instead (AD0-102).
   */
  index?: readonly string[];
  /** What the list is doing: in the rows' place when there are none (reading, no match), else at its end. */
  status?: ListStatusProps;
  /** The end of the list came into view: read the next page. */
  onEndReached?: () => void;
  /**
   * The photo of an item's avatar, by its key, as a hook each row calls as it draws (a photo is read from its source
   * for the rows on screen only). Without it the rows draw the items' own `photo`s.
   */
  usePhoto?: (key: string) => PhotoRead;
  action?: ActionAreaProps;
};

/** A list with no photo reader draws what its items hold. */
function noPhoto(): PhotoRead {
  return {};
}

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
      {...(props.usePhoto === undefined ? {} : { usePhoto: props.usePhoto })}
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
    <View style={{ gap: theme.layout.item }}>
      {props.title === undefined ? null : (
        <View style={{ paddingHorizontal: margins.title }}>
          <Text textStyle="screenTitle" heading>
            {props.title}
          </Text>
        </View>
      )}
      {multi ? <Strip {...props} /> : null}
      {/* The callout stays once something is picked, under the strip: the page keeps its one explanation and its component (AD4-16). */}
      {multi && props.strip.length > 0 && props.callout !== undefined ? (
        <View style={{ paddingHorizontal: margins.list }}>
          <Callout {...props.callout} />
        </View>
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
    usePhoto: SelectableListProps["usePhoto"];
  }>,
) {
  const { item, segment } = props.entry;
  const usePhoto = props.usePhoto ?? noPhoto;
  const read = usePhoto(item.key);
  const photo = read.photo ?? item.photo;
  return (
    <Row
      density="contact"
      title={labelMain({ text: item.name, note: item.note ?? null })}
      {...(item.note === undefined ? {} : { titleNote: item.note })}
      {...(item.subtitle === undefined ? {} : { subtitle: item.subtitle })}
      leading={{
        kind: "avatar",
        name: item.name,
        ...(photo === undefined ? {} : { photo }),
        ...(read.onPhotoError === undefined
          ? {}
          : { onPhotoError: read.onPhotoError }),
        ...(read.photoPending === true ? { photoPending: true } : {}),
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

/**
 * The list with its letter control in its right margin (iOS's A–Z index,
 * Android's fast scroller), ending `above` the bottom of the list (the bottom
 * action's room), never under the action. The rows end `layout.letterIndexInset`
 * short of the column, so the letters are not against their cards (S9); the
 * search and the help above them keep the page's margin.
 */
function Indexed(
  props: r<{ index: ReactNode; above: number; children: ReactNode }>,
) {
  const [room, setRoom] = useState<number | null>(null);
  const inset = useTheme().layout.letterIndexInset;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, paddingRight: inset }}>{props.children}</View>
      <View
        pointerEvents="box-none"
        onLayout={(event: r<LayoutChangeEvent>) =>
          setRoom(event.nativeEvent.layout.height)
        }
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: props.above,
          justifyContent: "center",
        }}
      >
        <IndexRoomContext value={room}>{props.index}</IndexRoomContext>
      </View>
    </View>
  );
}

/**
 * The list's letter control: iOS's A–Z index; Android's fast scroller beside
 * its sticky letter headers (AD0-102), which follows the scroll (`progress`)
 * and moves the list to the share of it the thumb is dragged to. A letter of
 * the index jumps to the first group at or after it.
 */
function letterControl(
  theme: r<Theme>,
  control: r<{
    letters: readonly string[];
    entries: readonly Entry[];
    progress: Animated.Value;
    list: RefObject<FlashListRef<Entry> | null>;
  }>,
): ReactNode {
  const go = (index: number | null) => {
    if (index !== null)
      void control.list.current?.scrollToIndex({ index, animated: false });
  };
  if (theme.platform === "ios")
    return (
      <LetterIndex
        letters={control.letters}
        onChange={(letter: string) => go(jumpIndex(control.entries, letter))}
      />
    );
  return (
    <FastScroller
      progress={control.progress}
      letterAt={(share: number) => shareLetter(control.entries, share)}
      onScrub={(share: number) => go(shareIndex(control.entries, share))}
    />
  );
}

/**
 * The room the list leaves for its host's bar (AD0-62): under a transparent
 * bar the page runs the window's whole height, under the bar, so it leaves the
 * bar's height; under an opaque bar the page is already that much shorter
 * (and in a sheet or below a pinned title shorter still), so it leaves none.
 * So it never draws under the bar or the status bar, whoever hosts it.
 */
function useBarRoom() {
  const header = useContext(HeaderHeightContext) ?? 0;
  const { height: window } = useWindowDimensions();
  const [height, setHeight] = useState<number | null>(null);
  const onLayout = (event: r<LayoutChangeEvent>) =>
    setHeight(event.nativeEvent.layout.height);
  return {
    onLayout,
    room: height === null ? 0 : Math.max(0, header - (window - height)),
  };
}

/** A pick of one is a single choice (a radio); any other a multiple one. */
function kindOf(max: number | undefined): "single" | "multi" {
  return max === 1 ? "single" : "multi";
}

/** What the list is doing: in the rows' place when there are none, else at their end. */
function statusEnds(props: r<SelectableListProps>) {
  const { status } = props;
  const shown = status === undefined ? null : <ListStatus {...status} />;
  return {
    ListEmptyComponent: shown,
    ListFooterComponent: props.items.length === 0 ? null : shown,
  };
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
  const [picked, kind] = [new Set(props.selected), kindOf(props.max)];
  const sticky = theme.platform === "android" && loaded;
  // The rows redraw when the picks or the list's being off change.
  const redraw = useMemo(
    () => ({ selected: props.selected, disabled: props.disabled }),
    [props.selected, props.disabled],
  );
  const listRef = useRef<FlashListRef<Entry>>(null);
  const progress = useRef(new Animated.Value(0)).current;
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
            usePhoto={props.usePhoto}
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
      onScroll={(event: r<{ nativeEvent: NativeScrollEvent }>) =>
        progress.setValue(scrolledShare(event.nativeEvent))
      }
      scrollEventThrottle={16}
      contentContainerStyle={{
        // The room the field above keeps from the first row (the pinned top ends at the field); the fade over it ends above the first row's ink.
        paddingTop: theme.layout.item,
        paddingBottom: inset + theme.layout.section,
      }}
      ListHeaderComponent={
        props.selectAll === undefined || props.max === 1 ? null : (
          <SelectAllRow {...props.selectAll} />
        )
      }
      {...statusEnds(props)}
    />
  );
  const faded = <TopFaded>{list}</TopFaded>;
  if (props.index === undefined || props.items.length === 0) return faded;
  return (
    <Indexed
      above={area + theme.layout.section}
      index={letterControl(theme, {
        letters: props.index,
        entries,
        progress,
        list: listRef,
      })}
    >
      {faded}
    </Indexed>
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
 * list grouped by letter has the A–Z index in the list's right margin on iOS
 * (Android's sticky letter headers do that job). It never draws above its
 * host's bar or the status bar.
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
  const bar = useBarRoom();
  const page = (
    <View onLayout={bar.onLayout} style={{ flex: 1, paddingTop: bar.room }}>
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
