import {
  GlassEffectContainer,
  HStack,
  Host,
  RNHostView,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  onTapGesture,
} from "@expo/ui/swift-ui/modifiers";
import { useState, type ReactNode } from "react";
import {
  Pressable,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated from "react-native-reanimated";
import { IconButton } from "../../../controls/IconButton";
import { Icon } from "../../../primitives/Icon";
import { useGlyphBox } from "../../../primitives/iconSize";
import { nativeFont } from "../../../theme/typeStyles";
import { useTheme } from "../../../theme/useTheme";
import { composerGlass } from "../composer/glass";
import {
  Clone,
  Pressing,
  QuoteBar,
  useRowBox,
  type ReplyStripProps,
} from "./ReplyStripParts";
import { useEmergence } from "./useEmergence";

/** The glass count hugs its digit (OWN-2): a capsule this high, not the near-black disc the Android count is. */
const COUNT_SIDE = 24;

/**
 * The count as the system draws it (OWN-2, T16): a glass capsule tinted with the accent in the strip's own container,
 * the very tint Send takes while it can send, so it shows the system's edge and lands on Send's tone in both looks.
 * It is a shape of the SwiftUI host, so a press on it brings the sheet up as a press on the strip does.
 */
function GlassCount(props: r<{ count: number; onPress: (() => void) | null }>) {
  const theme = useTheme();
  const side = COUNT_SIDE;
  return (
    <SwiftText
      modifiers={[
        font(nativeFont("caption", "ios", { strong: true })),
        foregroundStyle(theme.color.text.onAccent),
        frame({ width: side, height: side }),
        composerGlass(theme, "circle", { tint: theme.color.accent.fill }),
        ...(props.onPress === null ? [] : [onTapGesture(props.onPress)]),
      ]}
    >
      {String(props.count)}
    </SwiftText>
  );
}

/** The width the strip's controls take on iOS: what is left of the strip is the clone's. */
function useIosParts(props: r<ReplyStripProps>, width: number) {
  const theme = useTheme();
  const chevron = useGlyphBox("iconButtonSmall");
  const gap = theme.spacing[3];
  const chip = props.expand !== null && props.count > 0;
  const right = (props.expand === null ? 0 : chevron + gap) + theme.size.hit;
  const left = width - right - gap - (chip ? COUNT_SIDE + gap : 0);
  return { gap, chip, right, left: Math.max(theme.size.hit, left) };
}

/**
 * The strip's shape (OWN-2, T13, T16): the system's Liquid Glass, a rounded rectangle with the field's corners across
 * the composer's width, with the count a glass chip of the same container, tinted as Send is, between the clone and the
 * trailing controls. It is a host of its own in the room above the composer, so it never changes the composer's
 * frame (UL-71-PUSH-5 N1): it rises and fades out in its own slot (`useEmergence`) and never crosses the field. The clone
 * and the controls are React Native's inside the glass, each laid out at the width the strip leaves it: a React Native
 * view in a SwiftUI host is laid out at the width it is given.
 */
function GlassStrip(props: r<ReplyStripProps & { width: number }>) {
  const theme = useTheme();
  const parts = useIosParts(props, props.width);
  const box = useRowBox();
  const open = props.expand?.onPress ?? null;
  return (
    <HStack spacing={parts.gap} modifiers={[composerGlass(theme, "field")]}>
      <RNHostView matchContents>
        <View style={{ width: parts.left }}>
          <Pressing strip={props} box={box}>
            <Icon name="reply" size="iconButtonSmall" />
            <QuoteBar />
            <Clone {...props} />
          </Pressing>
        </View>
      </RNHostView>
      {parts.chip && <GlassCount count={props.count} onPress={open} />}
      <RNHostView matchContents>
        <View
          style={{
            width: parts.right,
            flexDirection: "row",
            alignItems: "center",
            gap: parts.gap,
          }}
        >
          {open !== null && (
            // The chevron presses as the rest of the strip does; the strip's own press is what a screen reader reads.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Expand"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              onPress={open}
            >
              <Icon name="up" size="iconButtonSmall" tone="secondary" />
            </Pressable>
          )}
          <IconButton
            icon="close"
            emphasis="tertiary"
            size="small"
            accessibilityLabel={props.closeLabel}
            onPress={props.onClose}
          />
        </View>
      </RNHostView>
    </HStack>
  );
}

/**
 * iOS: the reply's strip, a glass shape in a host of its own above the composer's row (UL-71-PUSH-5 N1: the row's host
 * keeps its height, so the composer stays on the bottom inset whatever the strip or the sheet do). It rises out of the
 * room above the field and fades out where it stood, drawn above the row and never over the field (`useEmergence`); the
 * timeline makes room as it rises.
 */
export function ReplyStripIos(props: r<ReplyStripProps>): ReactNode {
  const theme = useTheme();
  const window = useWindowDimensions();
  const motion = useEmergence(
    props.leaving === true,
    props.dock?.room,
    props.dock?.onMeasured,
  );
  const [width, setWidth] = useState(window.width - 2 * theme.spacing[4]);
  return (
    <Animated.View
      pointerEvents={props.leaving === true ? "none" : "auto"}
      style={motion.style}
    >
      <View
        onLayout={(event: r<LayoutChangeEvent>) =>
          setWidth(event.nativeEvent.layout.width)
        }
      >
        <Host
          colorScheme={theme.scheme}
          matchContents={{ vertical: true }}
          style={{ alignSelf: "stretch" }}
          // The glass host's own layout is the strip's height: React Native's, taken before it, is a placeholder (93, then 76).
          onLayoutContent={(event: r<{ nativeEvent: { height: number } }>) =>
            motion.measure(event.nativeEvent.height)
          }
        >
          <GlassEffectContainer spacing={theme.layout.item}>
            <GlassStrip {...props} width={width} />
          </GlassEffectContainer>
        </Host>
      </View>
    </Animated.View>
  );
}
