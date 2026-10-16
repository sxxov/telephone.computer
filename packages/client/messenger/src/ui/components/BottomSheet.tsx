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
  children: ReactNode;
};

/**
 * A sheet over the screen, at most 55% of the window high, whose content
 * scrolls inside it under a bottom fade. Liquid Glass inset 8 pt from the
 * sides on iOS; a Material 3 tonal sheet on Android. The handle closes it, and
 * so does VoiceOver's escape gesture.
 */
export function BottomSheet(props: r<BottomSheetProps>) {
  const theme = useTheme();
  const window = useWindowDimensions();
  if (!props.visible) return null;
  const ios = theme.platform === "ios";
  const side = ios ? theme.space.sm : 0;
  const inset = ios ? theme.space.md : theme.space.lg;
  const radius = theme.radius.sheet;
  return (
    <View
      onAccessibilityEscape={props.onClose}
      style={{
        position: "absolute",
        left: side,
        right: side,
        bottom: props.bottomOffset ?? 0,
        maxHeight: sheetMaxHeight(
          window.height,
          props.maxHeightRatio ?? SHEET_MAX_HEIGHT_RATIO,
        ),
      }}
    >
      <GlassSurface
        tone="sheet"
        radius={ios ? radius : corners({ topLeft: radius, topRight: radius })}
        layout={{ flexShrink: 1 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Close ${props.label}`}
          hitSlop={hitSlopFor({ height: HANDLE_AREA })}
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
        <ScrollView
          showsVerticalScrollIndicator
          style={{ flexShrink: 1 }}
          contentContainerStyle={{
            paddingHorizontal: inset,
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
      </GlassSurface>
    </View>
  );
}
