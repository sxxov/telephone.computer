import { useCallback, useEffect, useRef, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { SHEET_DRAWN_AFTER_MS } from "../../../limits";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { hitSlopFor } from "../../primitives/hit";
import { SheetHandle } from "../../overlays/native/SheetHandle";
import { Surface } from "../../primitives/Surface";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { useSheetDrag } from "./sheetDrag";

const { grabber } = CONVERSATION.sheet;

/** The gesture root around the handle: its own size, not the root's default of filling the screen. */
const GESTURE_ROOT = { flex: 0 } as const;

export type ReplySheetProps = {
  /** The sheet's title, a fixed word of the product, never the person's or the message's: "Reply" by default (AD1-32). */
  title?: string;
  /** How tall the sheet may be; its suggestions scroll inside it beyond. */
  maxHeight: number;
  /** The real reply, first, with a divider under it; null when there is none. */
  replied: ReactNode;
  /** The suggestions (`SuggestionList`). */
  suggestions: ReactNode;
  /** The "Ask…" field at the bottom (`AskField`). */
  ask: ReactNode;
  /** Shrinks the sheet back into its strip: a tap on the handle, a drag down, a flick. */
  onCollapse: () => void;
  /** What the handle says to a screen reader: "Hide reply suggestions". */
  collapseLabel: string;
  /**
   * The sheet's layout has been still for `SHEET_DRAWN_AFTER_MS`: the one signal that its height is final, given as the sheet starts to
   * rise. What waits for the sheet's height (the dock's room, the list's hold of the message over it) waits for it (W4-SHEET-3).
   */
  onSettled: () => void;
};

/**
 * The handle, and a tap on it shrinks the sheet back. Android: the kit's M3
 * drag handle; iOS: the system grabber's look, since the app draws this sheet.
 */
function Handle(props: r<{ onCollapse: () => void; label: string }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onCollapse}
      // The grabber's strip is short; its touch reaches the platform's target.
      {...(ios ? { hitSlop: hitSlopFor(theme, { height: grabber.area }) } : {})}
      style={
        ios
          ? {
              height: grabber.area,
              alignItems: "center",
              justifyContent: "center",
            }
          : null
      }
    >
      {ios ? (
        <View
          style={{
            width: grabber.width,
            height: grabber.height,
            borderRadius: grabber.height / 2,
            backgroundColor: theme.color.text.tertiary,
          }}
        />
      ) : (
        <SheetHandle />
      )}
    </Pressable>
  );
}

/** iOS sets a sheet's title in the middle, Android's on the leading edge, as the kit's `Sheet` does. */
function SheetTitle(props: r<{ title: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: theme.spacing[4],
        paddingBottom: theme.spacing[3],
      }}
    >
      <Text
        textStyle="heading"
        heading
        align={theme.platform === "ios" ? "center" : "start"}
      >
        {props.title}
      </Text>
    </View>
  );
}

/**
 * How the sheet comes in: laid out at once (the dock measures it and the list lifts the message it answers), and not drawn until its
 * layout has been still for `SHEET_DRAWN_AFTER_MS`, then risen from the dock's bottom edge, which clips it, on the spatial spring. Its
 * first frames were the sheet at half height with its rows overlapping and the lifted message over them (C150, W4-SHEET-1).
 */
function useRise(settled: () => void) {
  const shown = useSharedValue(0);
  const height = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drawn = useRef(false);
  const onLayout = useCallback(
    (event: r<LayoutChangeEvent>) => {
      height.set(event.nativeEvent.layout.height);
      if (drawn.current) return;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        drawn.current = true;
        settled();
        shown.set(withSpring(1, physics(MOTION_ROLES.spatial.default)));
      }, SHEET_DRAWN_AFTER_MS);
    },
    [shown, height, settled],
  );
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const style = useAnimatedStyle(() => ({
    opacity: shown.get() > 0 ? 1 : 0,
    transform: [{ translateY: (1 - shown.get()) * height.get() }],
  }));
  return { style, onLayout };
}

/**
 * The reply sheet, up (ui.md 3.4, C137): drawn by the app above the composer,
 * which stays in view below it, since the platform sheets open in their own
 * window over the composer (DR-05). It sits on the kit `Sheet`'s surface, the
 * modal base with the sheet's corners, and draws no shadow: the timeline
 * behind it is dimmed by the modal scrim around the message it answers
 * (`Timeline`'s hold, §0 R-9, R3-26). Top to bottom: the drag handle, the
 * title, the real reply with a divider under it, the suggestions (scrolling
 * when they need more room), and the "Ask…" field. Dragging the handle down about 300
 * points, a flick, or a tap on it shrinks the sheet back into its strip; it
 * rises into place as it appears.
 */
export function ReplySheet(props: r<ReplySheetProps>) {
  const theme = useTheme();
  const inset = theme.spacing[4];
  // The gesture and its motion are gesture-handler's and Reanimated's handles, held here rather than passed in.
  const drag = useSheetDrag(props.onCollapse);
  const rise = useRise(props.onSettled);
  return (
    // The rise and the drag each write a transform, so each has a view of its own: one style array would keep only the last.
    <Animated.View
      style={[{ maxHeight: props.maxHeight }, rise.style]}
      onLayout={rise.onLayout}
    >
      <Animated.View style={[{ maxHeight: props.maxHeight }, drag.moved]}>
        <View
          style={{
            maxHeight: props.maxHeight,
            borderRadius: theme.radius.sheet,
            overflow: "hidden",
          }}
        >
          <Surface level="base" context="modal" shape="none">
            {/* The panel takes the bubble step of the conversation's ladder and its rows the reply step, so the sheet and the inline group are the same two tones in each look (OWN-4, T14). */}
            <View
              style={{
                backgroundColor: theme.color.surface.conversation.bubble,
              }}
            >
              {/*
               * A drag down takes hold of the handle. The sheet brings the root
               * its gesture needs, so it works wherever it is drawn (its
               * catalogue page crashed without one); under the conversation's
               * own root, gesture-handler keeps the outer one.
               */}
              <GestureHandlerRootView style={GESTURE_ROOT}>
                <GestureDetector gesture={drag.gesture}>
                  <View>
                    <Handle
                      onCollapse={props.onCollapse}
                      label={props.collapseLabel}
                    />
                  </View>
                </GestureDetector>
              </GestureHandlerRootView>
              <SheetTitle title={props.title ?? "Reply"} />
              {props.replied !== null && (
                <View
                  style={{
                    paddingHorizontal: inset,
                    paddingBottom: theme.spacing[3],
                    borderBottomWidth: theme.size.line,
                    borderBottomColor: theme.color.line.separator,
                    marginHorizontal: 0,
                  }}
                >
                  {props.replied}
                </View>
              )}
              <View style={{ height: theme.spacing[3] }} />
              <ScrollView
                // A suggestion tapped while the Ask field has the keyboard acts at once.
                keyboardShouldPersistTaps="handled"
                style={{ flexShrink: 1 }}
                contentContainerStyle={{ paddingHorizontal: inset }}
              >
                {props.suggestions}
              </ScrollView>
              <View style={{ padding: inset, paddingTop: theme.spacing[3] }}>
                {props.ask}
              </View>
            </View>
          </Surface>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
