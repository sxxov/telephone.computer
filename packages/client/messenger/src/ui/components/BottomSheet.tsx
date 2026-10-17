import type { ReactNode } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { SHEET_MAX_HEIGHT_RATIO } from "../../limits";
import { corners } from "../theme/radius";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import { ScrollEdge } from "./ScrollEdge";

/** The tallest a sheet gets in a window of this height. */
function sheetMaxHeight(windowHeight: number, ratio: number): number {
  return Math.floor(windowHeight * ratio);
}

/** The handle's touch area and its bar. */
const HANDLE_AREA = 28;

export type BottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Names the sheet for screen readers: "Reply suggestions". */
  label: string;
  /** Room kept below the sheet for a composer that stays on screen. */
  bottomOffset?: number;
  /** Share of the window the sheet may cover; the content scrolls inside it. */
  maxHeightRatio?: number;
  /**
   * Flush with the sides of the screen and rounded at the top only, as the
   * tall Search and Sources sheets are, instead of floating 8 pt in from them.
   */
  docked?: boolean;
  /**
   * The sheet's top edge sits this far below the window's top and the sheet
   * fills down to its bottom edge (the Search sheet rises to 60 pt).
   */
  topOffset?: number;
  /**
   * False when the content scrolls itself, such as a virtualized list: it
   * then fills the sheet instead of sitting inside a scroll view.
   */
  scroll?: boolean;
  /** Dims the screen behind the sheet; touching the dim closes the sheet. */
  dim?: boolean;
  /**
   * The sheet's height once it is laid out, and each time it changes, so a
   * screen behind it can make room (the reply sheet keeps its message above
   * the sheet's top edge).
   */
  onHeight?: (height: number) => void;
  /** A control in the sheet's top right corner, such as a Close button; it stays while the content scrolls. */
  corner?: ReactNode;
  children: ReactNode;
};

/** The dim is only for touches: the handle and the escape gesture close the sheet for screen readers. */
function Dim(props: r<{ onClose: () => void }>) {
  const theme = useTheme();
  return (
    <Pressable
      {...HIDDEN}
      onPress={props.onClose}
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: theme.colors.scrim,
      }}
    />
  );
}

/** The grab handle: a bar that closes the sheet, with a touch area around it. */
function Handle(props: r<{ label: string; onClose: () => void }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Close ${props.label}`}
      hitSlop={hitSlopFor(theme, { height: HANDLE_AREA })}
      onPress={props.onClose}
      style={{
        height: HANDLE_AREA,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        {...HIDDEN}
        style={{
          width: ios ? 36 : 32,
          height: ios ? 5 : 4,
          borderRadius: 3,
          backgroundColor: theme.colors.labelTertiary,
        }}
      />
    </Pressable>
  );
}

/** The sheet's content: inside a scroll view that fades at the bottom, or filling the sheet. */
function Body(
  props: r<{ scroll: boolean; inset: number; children: ReactNode }>,
) {
  const theme = useTheme();
  if (!props.scroll) return <View style={{ flex: 1 }}>{props.children}</View>;
  return (
    <>
      <ScrollView
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
        contentContainerStyle={{
          paddingHorizontal: props.inset,
          paddingBottom: theme.size.sheetFade + theme.space.lg,
        }}
      >
        {props.children}
      </ScrollView>
      <ScrollEdge
        edge="bottom"
        height={theme.size.sheetFade}
        color="surfaceSheet"
      />
    </>
  );
}

/**
 * A sheet over the screen, at most 55% of the window high, whose content
 * scrolls inside it under a bottom fade. Liquid Glass inset 8 pt from the
 * sides on iOS; a Material 3 tonal sheet on Android. The handle closes it, and
 * so does VoiceOver's escape gesture. A `docked` sheet is flush with the
 * sides, and with a `topOffset` it is the full-height sheet of Search.
 */
export function BottomSheet(props: r<BottomSheetProps>) {
  const theme = useTheme();
  const window = useWindowDimensions();
  if (!props.visible) return null;
  const flush = theme.platform !== "ios" || props.docked === true;
  const side = flush ? 0 : theme.space.sm;
  const radius = theme.radius.sheet;
  const fixed = props.topOffset !== undefined;
  const sheet = (
    <View
      onAccessibilityEscape={props.onClose}
      onLayout={(event) => props.onHeight?.(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left: side,
        right: side,
        bottom: props.bottomOffset ?? 0,
        ...(props.topOffset === undefined
          ? {
              maxHeight: sheetMaxHeight(
                window.height,
                props.maxHeightRatio ?? SHEET_MAX_HEIGHT_RATIO,
              ),
            }
          : { top: props.topOffset }),
      }}
    >
      <GlassSurface
        tone="sheet"
        radius={flush ? corners({ topLeft: radius, topRight: radius }) : radius}
        layout={fixed ? { flex: 1 } : { flexShrink: 1 }}
      >
        <Handle label={props.label} onClose={props.onClose} />
        {props.corner !== undefined && (
          <View
            style={{
              position: "absolute",
              top: theme.space.sm,
              right: theme.space.lg,
            }}
          >
            {props.corner}
          </View>
        )}
        <Body
          scroll={props.scroll !== false}
          inset={flush ? theme.space.lg : theme.space.md}
        >
          {props.children}
        </Body>
      </GlassSurface>
    </View>
  );
  if (props.dim !== true) return sheet;
  return (
    <>
      <Dim onClose={props.onClose} />
      {sheet}
    </>
  );
}
