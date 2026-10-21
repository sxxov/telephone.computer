import { FlashList } from "@shopify/flash-list";
import type { ReactElement } from "react";
import { View } from "react-native";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope } from "../controls/actionInset";
import { EmptyState, type EmptyStateProps } from "../lists/EmptyState";
import { ListStatus, type ListStatusProps } from "../lists/ListStatus";
import { resolveSurface, SurfaceContext } from "../primitives/surfaceContext";
import { useTheme } from "../theme/useTheme";
import { HeaderBar } from "./header/HeaderBar";
import { HeaderContent } from "./header/HeaderContent";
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
  /** What the page shows while it has no items. */
  empty?: EmptyStateProps;
  /** The list's state after its rows: reading more, or failed. */
  status?: ListStatusProps;
  /** The person scrolled near the end: read the next page. */
  onEndReached?: () => void;
  action?: ActionAreaProps;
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
  empty: EmptyStateProps | undefined;
  status: ListStatusProps | undefined;
  onEndReached: (() => void) | undefined;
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

/** The virtualised rows, with what comes before them, their empty state and their end. */
function Rows(props: r<ListParts & { before: ReactElement | null }>) {
  const { rows } = props;
  return (
    <FlashList
      data={rows.data}
      keyExtractor={rows.key}
      renderItem={({ item }: r<{ item: unknown }>) => rows.render(item)}
      // iOS starts the rows under the transparent bar, and the large title collapses as this list scrolls.
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      onScroll={props.state.onScroll}
      scrollEventThrottle={SCROLL_THROTTLE}
      {...(props.onEndReached === undefined
        ? {}
        : {
            onEndReached: props.onEndReached,
            onEndReachedThreshold: END_THRESHOLD,
          })}
      ListHeaderComponent={props.before}
      ListEmptyComponent={
        props.empty === undefined ? null : <EmptyState {...props.empty} />
      }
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
function ContainedList(props: r<ListParts>) {
  const theme = useTheme();
  const raised = resolveSurface(
    theme,
    pageSurface(theme, "plain"),
    "raised",
    undefined,
  );
  const corner = theme.radius.sheet;
  return (
    <View style={{ flex: 1 }}>
      <HeaderContent header={props.header} state={props.state} />
      <SurfaceContext value={raised}>
        <View
          style={{
            flex: 1,
            backgroundColor: raised.fill,
            borderTopLeftRadius: corner,
            borderTopRightRadius: corner,
            overflow: "hidden",
          }}
        >
          <Rows
            {...props}
            before={<View style={{ height: theme.layout.item }} />}
          />
        </View>
      </SurfaceContext>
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
  const parts: ListParts = {
    rows: props.rows,
    state,
    header: props.header,
    empty: props.empty,
    status: props.status,
    onEndReached: props.onEndReached,
  };
  const contained = theme.platform === "android" && surface === "plain";
  return (
    <SurfaceContext value={pageSurface(theme, surface)}>
      <HeaderBar
        header={props.header}
        state={state}
        page={pageColor(theme, surface)}
      />
      {contained ? (
        <ContainedList {...parts} />
      ) : (
        <Rows
          {...parts}
          before={<HeaderContent header={props.header} state={state} />}
        />
      )}
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </SurfaceContext>
  );
}

/**
 * A page that is one long list: its header stack, the rows (FlashList, each
 * a kit `Row` or a domain row on it), their empty state and their end
 * (`ListStatus`), and the bottom action, with its surface context, safe
 * areas and the action area's inset. The header scrolls with the rows; on
 * Android its large title moves into the toolbar once it has scrolled under
 * it. iOS keeps the plain page; Android's plain list keeps its rounded
 * container.
 */
export function ListScreen<Item>(props: r<ListScreenProps<Item>>) {
  const rows: RowSource = {
    data: props.items,
    // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`, handed back untouched.
    key: (item: unknown) => props.keyOf(item as r<Item>),
    render: (item: unknown) => props.renderItem(item as r<Item>),
  };
  return (
    <ActionAreaScope>
      <ListBody {...props} rows={rows} />
    </ActionAreaScope>
  );
}
