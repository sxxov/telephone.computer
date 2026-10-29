import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useEffect, useRef, type ReactElement } from "react";
import { Animated, View } from "react-native";
import { useTabSwipe } from "./tabSwipe";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope } from "../controls/actionInset";
import { EmptyState, type EmptyStateProps } from "../lists/EmptyState";
import { ListStatus, type ListStatusProps } from "../lists/ListStatus";
import { SurfaceContext } from "../primitives/surfaceContext";
import { useTheme } from "../theme/useTheme";
import { HeaderBar } from "./header/HeaderBar";
import { useHeldBehind } from "./useHeldBehind";
import { HeaderContent } from "./header/HeaderContent";
import { ListSheet } from "./ListSheet";
import { ListSkeleton, type ListSkeletonShape } from "./ListSkeleton";
import { Arriving, Cover, useCoverReveal } from "./reveal/coverReveal";
import { KeptRows, SearchLayer } from "./header/SearchLayer";
import { SelectionBar } from "./SelectionBar";
import type { SelectionBarProps } from "./selectionTypes";
import { useHeaderState, type HeaderState } from "./header/state";
import type { ScreenHeaderProps } from "./header/types";
import { useEndRoom } from "./room";
import { pageColor, pageSurface } from "./surfaces";

export type ListScreenProps<Item> = {
  header: ScreenHeaderProps;
  items: readonly Item[];
  /** The key that keeps an item's row across renders. */
  keyOf: (item: r<Item>) => string;
  /** An item's row: a kit `Row` or a domain row built on it. */
  renderItem: (item: r<Item>) => ReactElement;
  /**
   * What the rows sit on (§0 R-1). `plain` (the default), one long list of
   * full-bleed rows such as the chats: iOS's plain white or black page
   * (RFC §5.5); on Android the header on the page tone over one raised
   * container with large top corners that holds the rows and runs to the
   * bottom edge (the owner kept it, RFC §11). `page`: the page tone under
   * rows drawn as groups (each `Row` with its `segment`), on both platforms.
   */
  surface?: "plain" | "page";
  /** Between the header and the first row, scrolling with the rows: callouts about the list. */
  before?: ReactElement;
  /** What the page shows in the rows' place while search is active: the header's search results. */
  searchResults?: ReactElement;
  /**
   * The page is search itself (one chat's search): its results are the page
   * whether or not the bar's field is active, so iOS, whose system field only
   * activates once it is on screen, never opens on a blank page (AD1-27).
   */
  searchOnly?: boolean;
  /** What the page shows while it has no items, centred in the room under the header. */
  empty?: EmptyStateProps;
  /**
   * The rows are still being read: placeholder rows of this shape fill the room instead of `empty` (the list
   * keeps the size it will have, and nothing moves when the rows arrive).
   */
  skeleton?: ListSkeletonShape;
  /** The list's state after its rows: reading more, or failed. */
  status?: ListStatusProps;
  /** The person scrolled near the end: read the next page. */
  onEndReached?: () => void;
  /** An item to bring into view, by its key: each new value scrolls the rows to it (a memory's replacement). */
  reveal?: { key: string };
  /** The rows started or stopped moving under the finger or by momentum: reads that wait for a still list. */
  onScrollingChange?: (scrolling: boolean) => void;
  action?: ActionAreaProps;
  /**
   * Selection mode over the rows: the bar takes the count, the close and the actions, and on iOS the rows fade into
   * the page under its capsule and end above it (AD5-6).
   */
  selection?: Omit<SelectionBarProps, "floor">;
};

/** The rows with their item type erased: the list only hands each item back to the screen's own functions. */
type RowSource = {
  data: readonly unknown[];
  key: (item: unknown) => string;
  render: (item: unknown) => ReactElement;
};

type ListParts = {
  rows: RowSource;
  state: HeaderState;
  header: ScreenHeaderProps;
  before: ReactElement | undefined;
  empty: EmptyStateProps | undefined;
  skeleton: ListSkeletonShape | undefined;
  status: ListStatusProps | undefined;
  onEndReached: (() => void) | undefined;
  onScrollingChange: ((scrolling: boolean) => void) | undefined;
  /** Android: the chosen filter; a change takes the rows back to their top. */
  topKey: string | undefined;
  reveal: { key: string } | undefined;
};

/** How far before its end a list asks for the next page, in screen heights. */
const END_THRESHOLD = 0.5;

/** The scroll events a header reads arrive about once a frame. */
const SCROLL_THROTTLE = 16;

/** After the rows: the list's state, then the room that clears the bottom. */
function ListEnd(props: r<{ status: ListStatusProps | undefined }>) {
  const room = useEndRoom();
  return (
    <View style={{ paddingBottom: room }}>
      {props.status === undefined ? null : <ListStatus {...props.status} />}
    </View>
  );
}

/** The scroll events that say when the rows start and stop moving. */
function movingHandlers(report: ((scrolling: boolean) => void) | undefined) {
  if (report === undefined) return {};
  return {
    onScrollBeginDrag: () => report(true),
    onScrollEndDrag: () => report(false),
    onMomentumScrollBegin: () => report(true),
    onMomentumScrollEnd: () => report(false),
  };
}

/** The list holds no item in place when others arrive above it: it is read from its top (AD2-9's cause, FlashList's default). */
const KEEP_NOTHING = { disabled: true } as const;

/** What takes the rows' place while there are none: placeholder rows while they are read, else the empty state. */
function emptyOf(
  props: r<ListParts>,
  progress: Animated.Value,
): ReactElement | null {
  if (props.skeleton !== undefined)
    return <ListSkeleton shape={props.skeleton} />;
  return props.empty === undefined ? null : (
    <Arriving progress={progress}>
      <EmptyState {...props.empty} />
    </Arriving>
  );
}

/**
 * The placeholder rows' leaving (OWN-6, T13): the rows replace them in place, so the rows fade in as the placeholder
 * fades out over the same room, never a hard swap. The placeholder hangs from a zero-height box at the header's end,
 * which is where the list's own rows start; the rows are later siblings, so they draw over it.
 */
function useRowsReveal(skeleton: r<ListSkeletonShape> | undefined) {
  const reveal = useCoverReveal(skeleton !== undefined);
  const last = useRef(skeleton);
  if (skeleton !== undefined) last.current = skeleton;
  const leaving = skeleton === undefined ? last.current : undefined;
  const cover =
    reveal.covering && leaving !== undefined ? (
      <Cover progress={reveal.progress} hangs>
        <ListSkeleton shape={leaving} />
      </Cover>
    ) : null;
  return { progress: reveal.progress, cover };
}

/** The virtualised rows, with what comes before them, their empty state and their end. */
function Rows(props: r<ListParts & { top: ReactElement | null }>) {
  const { rows } = props;
  const empty = rows.data.length === 0;
  const list = useRef<FlashListRef<unknown>>(null);
  useEffect(() => {
    if (props.topKey !== undefined)
      list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [props.topKey]);
  // Only a new request scrolls: the rows changing under it do not, so the effect reads the latest rows.
  const latest = useRef(rows);
  latest.current = rows;
  const { reveal } = props;
  const arriving = useRowsReveal(props.skeleton);
  // iOS: the scroll indicator ends where the list's end room does, not under the bottom floor's fade (the room is the floor's or the action area's fade, the system's own inset aside).
  const room = useEndRoom();
  useEffect(() => {
    if (reveal === undefined) return;
    const shown = latest.current;
    const index = shown.data.findIndex(
      (item: unknown) => shown.key(item) === reveal.key,
    );
    if (index >= 0) void list.current?.scrollToIndex({ index, animated: true });
  }, [reveal]);
  return (
    <FlashList
      ref={list}
      data={rows.data}
      keyExtractor={rows.key}
      renderItem={({ item }: r<{ item: unknown }>) => (
        <Arriving progress={arriving.progress}>{rows.render(item)}</Arriving>
      )}
      // iOS starts the rows under the transparent bar, and the large title collapses as this list scrolls.
      contentInsetAdjustmentBehavior="automatic"
      // FlashList keeps the item that was first where it was when rows arrive above it, which scrolled them out of sight
      // under the bar: a page of rows is read from its top.
      maintainVisibleContentPosition={KEEP_NOTHING}
      keyboardShouldPersistTaps="handled"
      scrollIndicatorInsets={{ bottom: room }}
      onScroll={props.state.onScroll}
      scrollEventThrottle={SCROLL_THROTTLE}
      {...movingHandlers(props.onScrollingChange)}
      // With no rows the empty state takes the room left under the header, and centres in it.
      {...(empty ? { contentContainerStyle: { flexGrow: 1 } } : {})}
      {...(props.onEndReached === undefined
        ? {}
        : {
            onEndReached: props.onEndReached,
            onEndReachedThreshold: END_THRESHOLD,
          })}
      ListHeaderComponent={
        <View>
          {props.top}
          {arriving.cover}
        </View>
      }
      ListEmptyComponent={emptyOf(props, arriving.progress)}
      ListFooterComponent={<ListEnd status={props.status} />}
    />
  );
}

/**
 * Android's chat list (DR-16, kept by the owner, RFC §11): the header on the
 * page tone stays, and under it one raised container with the extra large
 * top corners holds the rows, scrolls them inside it and runs to the bottom
 * edge. The title never scrolls away, so it never moves into the toolbar.
 */
function ContainedList(
  props: r<ListParts & { results: ReactElement | undefined }>,
) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      {/* The header keeps its place while search starts, so its field keeps its focus and keyboard. */}
      <HeaderContent header={props.header} state={props.state} />
      {props.results ?? (
        <ListSheet fill>
          <Swiped header={props.header} searching={false}>
            <Rows
              {...props}
              state={{ ...props.state, onScroll: noScroll }}
              top={
                <View style={{ paddingTop: theme.layout.item }}>
                  {props.before ?? null}
                </View>
              }
            />
          </Swiped>
        </ListSheet>
      )}
    </View>
  );
}

/**
 * The rows under filter pills follow a sideways swipe to the next or the
 * previous filter (§0 R-7: swiping the list still switches Spaces), the list
 * sliding off and the next filter's rows coming in; the pills themselves
 * scroll and never take the swipe. Without filters, or while search is
 * active, it is the rows alone.
 */
function Swiped(
  props: r<{
    header: ScreenHeaderProps;
    searching: boolean;
    children: ReactElement;
  }>,
) {
  const filters = props.header.filters;
  const swipe = useTabSwipe(
    filters?.items ?? [],
    filters?.selected ?? "",
    filters?.onChange ?? noChange,
  );
  if (filters === undefined || props.searching) return props.children;
  return (
    <View {...swipe.handlers} style={{ flex: 1 }}>
      <Animated.View style={[{ flex: 1 }, swipe.style]}>
        {props.children}
      </Animated.View>
    </View>
  );
}

/** A swipe with no filters to move between chooses nothing. */
function noChange(): void {}

/** The rows of a contained list scroll inside their container, never under the bar: the bar and its title stay as they are. */
function noScroll(): void {}

/** While search is active its results take the rows' place, under the header (Android; iOS draws them over the rows, `SearchLayer`). */
function Searching(props: r<ListParts & { results: ReactElement }>) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1 }}>
      {theme.platform === "android" ? (
        <HeaderContent header={props.header} state={props.state} />
      ) : null}
      {props.results}
    </View>
  );
}

type ListBodyProps = Omit<
  ListScreenProps<unknown>,
  "items" | "keyOf" | "renderItem"
> & { rows: RowSource };

/** The screen inside its action area's scope, so the rows' end reads the area's room. */
function ListBody(props: r<ListBodyProps>) {
  const theme = useTheme();
  const state = useHeaderState(props.header);
  const surface = props.surface ?? "plain";
  const android = theme.platform === "android";
  const parts: ListParts = {
    rows: props.rows,
    state,
    header: props.header,
    before: props.before,
    empty: props.empty,
    skeleton: props.skeleton,
    status: props.status,
    onEndReached: props.onEndReached,
    onScrollingChange: props.onScrollingChange,
    reveal: props.reveal,
    // Android: a change of filter takes the rows back to their top, as a tab row does (the header stays over
    // them there); iOS leaves the offset, which counts the large title's inset.
    topKey: android ? props.header.filters?.selected : undefined,
  };
  const contained = android && surface === "plain";
  const results =
    state.searching || props.searchOnly === true
      ? props.searchResults
      : undefined;
  return (
    <SurfaceContext value={pageSurface(theme, surface)}>
      <HeaderBar
        header={props.header}
        state={state}
        page={pageColor(theme, surface)}
        followsScroll
      >
        {contained ? (
          <ContainedList {...parts} results={results} />
        ) : android && results !== undefined ? (
          <Searching {...parts} results={results} />
        ) : (
          <>
            <KeptRows hidden={results !== undefined}>
              <Swiped
                header={props.header}
                searching={android && state.searching}
              >
                <Rows
                  {...parts}
                  top={
                    <View>
                      <HeaderContent
                        header={props.header}
                        state={state}
                        kept={!android}
                      />
                      {props.before ?? null}
                    </View>
                  }
                />
              </Swiped>
            </KeptRows>
            {android ? null : (
              <SearchLayer results={results} page={pageColor(theme, surface)} />
            )}
          </>
        )}
        {props.action === undefined ? null : <ActionArea {...props.action} />}
        {props.selection === undefined ? null : (
          <SelectionBar {...props.selection} floor />
        )}
      </HeaderBar>
    </SurfaceContext>
  );
}

/**
 * A page that is one long list: its header stack, what comes before the
 * rows, the rows (FlashList, each a kit `Row` or a domain row on it), their
 * empty state (centred under the header, in the container on Android) and
 * their end (`ListStatus`), and the bottom action, with its surface context,
 * safe areas and the action area's inset. The header scrolls with the rows;
 * on Android its large title moves into the toolbar once it has scrolled
 * under it. iOS keeps the plain page; Android's plain list keeps its rounded
 * container. Under filter pills a sideways swipe moves to the next filter;
 * while search is active its results take the rows' place.
 */
export function ListScreen<Item>(props: r<ListScreenProps<Item>>) {
  const rows: RowSource = {
    data: props.items,
    // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`, handed back untouched.
    key: (item: unknown) => props.keyOf(item as r<Item>),
    render: (item: unknown) => props.renderItem(item as r<Item>),
  };
  return useHeldBehind(() => (
    <ActionAreaScope>
      <ListBody {...props} rows={rows} />
    </ActionAreaScope>
  ));
}
