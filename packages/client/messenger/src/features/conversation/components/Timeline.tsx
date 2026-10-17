import { FlashList } from "@shopify/flash-list";
import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import { PillButton } from "../../../ui/components/PillButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ScrollHandlers } from "../../media/api";
import type { BottomAnchor } from "../anchor";
import type { MessageRow, TimelineRow } from "../bubbles";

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
  /** The list's scroll events, which say when it settles (media reads wait for it). */
  scroll?: ScrollHandlers;
  footer: ReactElement | null;
  /** Keeps the newest rows in view as the list shrinks (the keyboard opens). */
  anchor: BottomAnchor;
  /** Where content starts below the floating header, and ends above the floating composer. */
  inset: { top: number; bottom: number };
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
        <Text role="caption" color="labelSecondary" center>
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
      <Text role="caption" strong color="labelSecondary" header>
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
 * A chat's messages, newest at the bottom. FlashList 2 has no `inverted`;
 * the list starts rendering from the bottom, keeps its position when older
 * pages arrive above, and reads the next older page near the top. Its
 * anchor keeps the bottom edge in place as it shrinks, as an inverted
 * list's is. The composer floats over it, so its content ends above it
 * (`inset`); the native bar floats over it on iOS, which the list's own content
 * inset accounts for.
 */
export function Timeline(props: r<TimelineProps>) {
  const theme = useTheme();
  return (
    <FlashList
      {...props.scroll}
      // On iOS the system starts the messages below the transparent bar; the
      // list is the screen's first scroll view, which the bar's scroll edge
      // effect follows.
      contentInsetAdjustmentBehavior="automatic"
      ref={props.anchor.attach}
      onScroll={props.anchor.onScroll}
      onLayout={props.anchor.onLayout}
      onContentSizeChange={props.anchor.onContentSizeChange}
      data={props.rows}
      keyExtractor={(row) => row.key}
      getItemType={itemType}
      extraData={props.extraData}
      renderItem={({ item }) =>
        item.kind === "day" ? (
          <Day label={item.label} />
        ) : (
          <>{props.renderMessage(item)}</>
        )
      }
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
      // Dragging the messages, or tapping beside a button, puts the keyboard
      // away; a button tapped while typing still acts at once.
      keyboardDismissMode="on-drag"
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
  );
}
