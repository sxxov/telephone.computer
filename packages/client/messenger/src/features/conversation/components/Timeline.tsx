import { FlashList } from "@shopify/flash-list";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { View } from "react-native";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PillButton } from "../../../ui/components/PillButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { BottomAnchor } from "../anchor";
import type { MessageRow, TimelineRow } from "../bubbles";
import type { SheetLift } from "../lift";
import type { DragHandlers } from "../reply-sheet";
import { ChatScrollContext, ChatScrollView } from "./ChatScrollView";

export type TimelineProps = {
  /** Oldest first; the list opens at the newest, at the bottom. */
  rows: readonly TimelineRow[];
  loading: boolean;
  failed: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry: () => void;
  /** The newest and oldest sequences on screen. */
  onVisible: (newest: string, oldest: string) => void;
  /** One message, with its bubble and what goes under it. */
  renderMessage: (row: r<MessageRow>) => ReactNode;
  /** Draws the rows again when it changes: names and memories arrive after the messages. */
  extraData: unknown;
  /**
   * The list's scroll events, which say when it settles (media reads wait for
   * it) and how far a drag went (a long one shrinks the reply sheet back).
   */
  scroll?: DragHandlers;
  footer: ReactElement | null;
  /** Keeps the newest rows in view as content grows below a list that shows its end. */
  anchor: BottomAnchor;
  /** Where content starts below the floating header, and ends above the floating composer. */
  inset: { top: number; bottom: number };
  /** How much less than its own height the keyboard lifts the list (see `ChatScroll.offset`). */
  keyboardOffset: number;
  /** The reply sheet's message, held floating over the sheet; null while the sheet is down. */
  lift: SheetLift | null;
};

type StartProps = Pick<
  TimelineProps,
  "loading" | "failed" | "hasOlder" | "loadingOlder" | "onLoadOlder" | "onRetry"
> & { empty: boolean };

/** A line above the oldest message: what is happening, or a button that reads on. */
function StartLine(props: r<{ text: string; onPress?: () => void }>) {
  const theme = useTheme();
  if (props.onPress === undefined)
    return (
      <View style={{ paddingVertical: theme.space.md }}>
        <Text role="caption" color="mutedForeground" center>
          {props.text}
        </Text>
      </View>
    );
  return (
    <PillButton
      variant="text"
      label={props.text}
      onPress={props.onPress}
      layout={{ alignSelf: "center" }}
    />
  );
}

function startText(props: r<StartProps>): string {
  return props.empty
    ? "No messages in this chat on this phone."
    : "Start of this chat on this phone.";
}

/** What sits above the oldest loaded message. */
function Start(props: r<StartProps>) {
  if (props.failed)
    return (
      <StartLine
        text="Messages could not be read. Try again"
        onPress={props.onRetry}
      />
    );
  if (props.loading || props.loadingOlder)
    return <StartLine text="Loading messages…" />;
  // Scrolling up reads the next page; the button serves assistive technology.
  if (props.hasOlder)
    return <StartLine text="Earlier messages" onPress={props.onLoadOlder} />;
  return <StartLine text={startText(props)} />;
}

/** A day label, centred above its day's messages. */
function Day(props: r<{ label: string }>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", paddingTop: theme.space.md }}>
      <Text role="caption" strong color="mutedForeground" header>
        {props.label}
      </Text>
    </View>
  );
}

// A row counts as on screen once any of it shows; fixed for the list's life.
const VIEWABILITY = { itemVisiblePercentThreshold: 1 };

/** Reports the on-screen range of messages; the list is oldest first and day labels are not messages. */
function visibleRange(
  viewable: readonly r<{ item: TimelineRow | null }>[],
  onVisible: TimelineProps["onVisible"],
): void {
  const sequences = viewable.flatMap(
    (entry: r<{ item: TimelineRow | null }>) =>
      entry.item?.kind === "message" ? [entry.item.event.sequence] : [],
  );
  const oldest = sequences[0];
  const newest = sequences.at(-1);
  if (oldest !== undefined && newest !== undefined) onVisible(newest, oldest);
}

function itemType(row: r<TimelineRow>): string {
  if (row.kind === "day") return "day";
  return row.event.media === null ? "text" : "media";
}

/**
 * The reply sheet's hold on the list (DR-17, `fc25ec21`): while the sheet is
 * up, its message is held floating just over it, and the rows after it, which
 * the sheet covers, are hidden so none shows between the message and the
 * sheet. When the sheet goes the list goes back to where it was. A drag of
 * the list hands it back to the reader: the rows show again and the message
 * is no longer held.
 */
function useLift(
  anchor: BottomAnchor,
  lift: r<SheetLift> | null,
): { hideAfter: number | null; letGo: () => void } {
  const [freed, setFreed] = useState<string | null>(null);
  const key = lift?.key ?? null;
  const holding = lift !== null && freed !== key;
  const index = lift?.index ?? -1;
  const above = lift?.above ?? 0;
  useEffect(() => {
    if (lift === null) anchor.release();
    else if (holding) anchor.lift({ index, above });
  }, [anchor, key, holding, index, above]);
  return {
    hideAfter: holding ? index : null,
    letGo: () => {
      if (!holding) return;
      anchor.letGo();
      setFreed(key);
    },
  };
}

/**
 * What the timeline tells its scroll view (`ChatScroll`), and what it tells
 * its anchor of the room below the content: the home indicator's height,
 * which iOS's automatic content inset adds, and the keyboard's padding.
 */
function useChatScroll(anchor: BottomAnchor, keyboardOffset: number) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const automatic = theme.platform === "ios" ? insets.bottom : 0;
  useEffect(() => anchor.setAutomatic(automatic), [anchor, automatic]);
  const onInsetChange = useCallback(
    (inset: r<{ bottom: number }>) => anchor.setPadding(inset.bottom),
    [anchor],
  );
  return useMemo(
    () => ({ offset: keyboardOffset, onInsetChange }),
    [keyboardOffset, onInsetChange],
  );
}

/** A row the sheet covers: kept in the list, so nothing moves, but not drawn or touched. */
function Covered(props: r<{ hidden: boolean; children: ReactNode }>) {
  if (!props.hidden) return <>{props.children}</>;
  return (
    <View
      style={{ opacity: 0 }}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {props.children}
    </View>
  );
}

/**
 * A chat's messages, newest at the bottom. FlashList 2 has no `inverted`;
 * the list starts rendering from the bottom, keeps its position when older
 * pages arrive above, and reads the next older page near the top. Its scroll
 * view follows the keyboard (`ChatScrollView`), so the messages and the
 * composer rise together and dragging the list down puts the keyboard away as
 * the finger moves; its anchor keeps the bottom edge in place as content
 * grows. The composer floats over it, so its content ends above it (`inset`);
 * the native bar floats over it on iOS, which the list's own content inset
 * accounts for.
 */
export function Timeline(props: r<TimelineProps>) {
  const theme = useTheme();
  const { anchor } = props;
  const scroll = useChatScroll(anchor, props.keyboardOffset);
  const { hideAfter, letGo } = useLift(anchor, props.lift);
  // The rows draw again when the sheet's hold changes which of them are hidden.
  const extraData = useMemo(
    () => ({ env: props.extraData, hideAfter }),
    [props.extraData, hideAfter],
  );
  const list = (
    <ChatScrollContext value={scroll}>
      <FlashList
        {...props.scroll}
        onScrollBeginDrag={(event) => {
          letGo();
          props.scroll?.onScrollBeginDrag(event);
        }}
        renderScrollComponent={ChatScrollView}
        // On iOS the system starts the messages below the transparent bar; the
        // list is the screen's first scroll view, which the bar's scroll edge
        // effect follows.
        contentInsetAdjustmentBehavior="automatic"
        ref={anchor.attach}
        onScroll={anchor.onScroll}
        onLayout={anchor.onLayout}
        onContentSizeChange={anchor.onContentSizeChange}
        onCommitLayoutEffect={anchor.onCommit}
        data={props.rows}
        keyExtractor={(row) => row.key}
        getItemType={itemType}
        extraData={extraData}
        renderItem={({ item, index }) => (
          <Covered hidden={hideAfter !== null && index > hideAfter}>
            {item.kind === "day" ? (
              <Day label={item.label} />
            ) : (
              props.renderMessage(item)
            )}
          </Covered>
        )}
        contentContainerStyle={{
          paddingTop: props.inset.top,
          paddingBottom: props.inset.bottom,
          paddingHorizontal: theme.space.lg,
        }}
        maintainVisibleContentPosition={{
          startRenderingFromBottom: true,
          autoscrollToBottomThreshold: 0.2,
          // A gliding scroll reports positions short of the end on its way,
          // which the anchor would take for the reader scrolling away.
          animateAutoScrollToBottom: false,
        }}
        onStartReached={
          props.hasOlder && !props.loadingOlder ? props.onLoadOlder : undefined
        }
        onStartReachedThreshold={0.5}
        // Dragging the messages down follows the finger with the keyboard
        // (iOS's own; Android's gesture area below); a button tapped while
        // typing still acts at once.
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        viewabilityConfig={VIEWABILITY}
        onViewableItemsChanged={({ viewableItems }) =>
          visibleRange(viewableItems, props.onVisible)
        }
        ListHeaderComponent={
          <Start
            empty={props.rows.length === 0}
            failed={props.failed}
            loading={props.loading}
            hasOlder={props.hasOlder}
            loadingOlder={props.loadingOlder}
            onLoadOlder={props.onLoadOlder}
            onRetry={props.onRetry}
          />
        }
        ListFooterComponent={props.footer}
      />
    </ChatScrollContext>
  );
  // Android drags the keyboard down with a gesture area around the list.
  return theme.platform === "android" ? (
    <KeyboardGestureArea interpolator="ios" style={{ flex: 1 }}>
      {list}
    </KeyboardGestureArea>
  ) : (
    list
  );
}
