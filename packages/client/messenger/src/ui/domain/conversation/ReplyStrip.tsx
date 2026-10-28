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
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Pressable,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { pressFeedback } from "../../primitives/press";
import { IconButton } from "../../controls/IconButton";
import { Icon } from "../../primitives/Icon";
import { useGlyphBox } from "../../primitives/iconSize";
import { Text } from "../../primitives/Text";
import { COMPOSER } from "../../theme/composer";
import { CONVERSATION } from "../../theme/conversation";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { composerGlass } from "./composer/glass";

const { strip } = CONVERSATION;

/** The glass count hugs its digit (OWN-2): a capsule this high, not the near-black disc the Android count is. */
const COUNT_SIDE = 24;

/** How long the strip takes to go back into the field: the effects spring settles in about this. */
const EXIT_MS = 160;

export type ReplyStripProps = {
  /** Who sent the message the reply answers, as its bubble names them; "You" for the user's own. */
  name: string;
  /** The message's text, a clone of the bubble's. */
  text: string;
  /** How many suggestions wait; none draws no count. */
  count: number;
  /** Brings the reply sheet up again, and what a screen reader says it does; null for a reply with no sheet. */
  expand: { onPress: () => void; label: string } | null;
  /** What a screen reader says for a strip with no sheet: "Replying to Mei". */
  replyingLabel: string;
  /** Ends the reply: the strip and the sheet go. */
  onClose: () => void;
  /** What a screen reader says for the close button: "Cancel reply". */
  closeLabel: string;
  /** The reply has ended and the strip is going back into the field (the screen holds it for that): it takes no room at once. */
  leaving?: boolean;
  /**
   * The room the strip takes above the row (its height and the gap), told when it comes and when it goes, as the
   * timeline rises and falls with it on the same spring (OWN-2); 0 when it is gone or leaving.
   */
  onRise?: (px: number) => void;
};

/**
 * The suggestions' count in a capsule: the number alone, no decoration
 * (AD0-49, AD0-33). Android: the accent with its own ink on the tonal strip. iOS draws its chip as a
 * glass shape of the strip's own container (`GlassCount`), never an app fill.
 */
function Count(props: r<{ count: number }>) {
  const theme = useTheme();
  if (props.count <= 0) return null;
  return (
    <View
      accessible={false}
      style={{
        minWidth: strip.countHeight,
        height: strip.countHeight,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: theme.spacing[3],
        borderRadius: strip.countHeight / 2,
        backgroundColor: theme.color.accent.fill,
      }}
    >
      <Text textStyle="caption" strong tone="onAccent">
        {String(props.count)}
      </Text>
    </View>
  );
}

/** Android, with a sheet: the count and the chevron up, the strip's controls. */
function Controls(props: r<{ count: number }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[3],
      }}
    >
      <Count count={props.count} />
      <Icon name="up" size="iconButtonSmall" tone="secondary" />
    </View>
  );
}

/** The message's clone: its sender and up to two lines (ui.md 3.4); it wraps or truncates in the width the trailing controls leave. */
function Clone(props: r<ReplyStripProps>) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[1] }}>
      <View>
        <Text textStyle="supporting" strong tone="secondary" lines={1}>
          {props.name}
        </Text>
        <Text textStyle="supporting" lines={2}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}

/** The strip's row box: at least a touch target tall, centred, the Reply glyph on the 16 pt margin. */
function useRowBox() {
  const theme = useTheme();
  return {
    minHeight: Math.max(strip.minHeight, theme.size.hit),
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    paddingLeft: theme.spacing[4],
  } as const;
}

/** What presses the strip: it brings the sheet up, and says so; a strip with no sheet is one element that says what it answers. */
function Pressing(
  props: r<{
    strip: r<ReplyStripProps>;
    box: r<ReturnType<typeof useRowBox>>;
    children: ReactNode;
  }>,
) {
  const theme = useTheme();
  const { expand } = props.strip;
  if (expand === null)
    return (
      <View
        accessible
        accessibilityLabel={props.strip.replyingLabel}
        style={props.box}
      >
        {props.children}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expand.label}
      onPress={expand.onPress}
      {...pressFeedback(theme, props.box, { row: true })}
    >
      {props.children}
    </Pressable>
  );
}

/**
 * Android: the strip's row, the Reply glyph, the message's clone, and, with a sheet,
 * the count and the chevron. Its glyphs share one size and one tone, the
 * close button's (AD0-49). The count and the chevron stay in one trailing
 * cluster with close at every text size, centred on the strip; the message wraps
 * or truncates in the width they leave (OWN-2).
 */
function Row(props: r<ReplyStripProps>) {
  const box = useRowBox();
  return (
    <Pressing strip={props} box={box}>
      <Icon name="reply" size="iconButtonSmall" />
      <QuoteBar />
      <Clone {...props} />
      {props.expand !== null && <Controls count={props.count} />}
    </Pressing>
  );
}

/** The quote's bar beside the clone, in the secondary label. */
function QuoteBar() {
  const theme = useTheme();
  return (
    <View
      style={{
        alignSelf: "stretch",
        width: CONVERSATION.quote.bar,
        borderRadius: CONVERSATION.quote.bar,
        backgroundColor: theme.color.text.secondary,
      }}
    />
  );
}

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
 * iOS (OWN-2, T16): the strip is the system's Liquid Glass, a rounded
 * rectangle with the field's corners across the composer's width in a container of its own, with the count a glass chip of
 * that container, tinted as Send is, between the clone and the trailing controls. The clone and the controls are React
 * Native's inside the glass, each laid out at the width the strip leaves it: a React Native view in a SwiftUI host is laid
 * out at the width it is given, so the strip reads its own from its layout.
 */
function GlassStrip(props: r<ReplyStripProps>) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width - 2 * theme.spacing[4]);
  const parts = useIosParts(props, width);
  const box = useRowBox();
  const open = props.expand?.onPress ?? null;
  return (
    <View
      onLayout={(event: r<LayoutChangeEvent>) =>
        setWidth(event.nativeEvent.layout.width)
      }
    >
      <Host
        colorScheme={theme.scheme}
        matchContents={{ vertical: true }}
        style={{ alignSelf: "stretch" }}
      >
        <GlassEffectContainer spacing={theme.layout.item}>
          <HStack
            spacing={parts.gap}
            modifiers={[composerGlass(theme, "field")]}
          >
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
        </GlassEffectContainer>
      </Host>
    </View>
  );
}

/**
 * How the strip comes and goes (OWN-2, T13): it rises out of the field on the spatial default spring, fading in as it
 * clears the field, and goes back into it, fading out, so it never pops in or out. Its height (and the gap above the
 * row) is told to the timeline as `onRise`, which rises on the same spring (the timeline's own `rise`), so the messages
 * make room as the strip does. A strip that is leaving takes no room at once (it is drawn above where it was, out of the
 * layout), so the timeline settles as the strip goes. Reduce Motion: a fade.
 */
function useEmergence(
  leaving: boolean,
  onRise: ((px: number) => void) | undefined,
) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState(0);
  const room = height + theme.layout.item;
  const laid = height > 0;
  useEffect(() => {
    if (leaving) {
      Animated.timing(progress, {
        toValue: 0,
        duration: EXIT_MS,
        useNativeDriver: true,
      }).start();
      return;
    }
    if (!laid) return;
    const start = () => {
      if (reduced.current === true)
        Animated.timing(progress, {
          toValue: 1,
          duration: MOTION_ROLES.duration.fade,
          useNativeDriver: true,
        }).start();
      else
        Animated.spring(progress, {
          toValue: 1,
          useNativeDriver: true,
          ...physics(MOTION_ROLES.spatial.default),
        }).start();
    };
    // Invisible until the strip, whose glass host lays itself out after React Native has, is laid out: two frames, so no frame shows it half laid out.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(start);
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [leaving, laid]);
  useEffect(() => {
    onRise?.(leaving || height === 0 ? 0 : room);
  }, [leaving, room]);
  // Gone with the strip: the timeline's room goes too.
  useEffect(() => () => onRise?.(0), []);
  const still = reduced.current === true;
  return {
    measure: (event: r<LayoutChangeEvent>) =>
      setHeight(event.nativeEvent.layout.height),
    style: {
      opacity: progress,
      transform: [
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [still ? 0 : room, 0],
          }),
        },
      ],
    },
    leavingStyle: leaving
      ? ({ position: "absolute", left: 0, right: 0, top: -room } as const)
      : null,
  };
}

/**
 * The reply's strip (ui.md 3.4), an ordinary row above the composer and the
 * one reply indicator (C137): the reply sheet shrunk back. The Reply glyph, a
 * clone of the message (its sender and two lines), the number of suggestions
 * waiting and a chevron up; tapping it brings the sheet up again. A reply with
 * no sheet shows the same strip without them. The close button at its end
 * ends the reply. iOS: Liquid Glass in the composer's family; Android: a row
 * of the field's tonal fill with 16 dp corners (OWN-2).
 */
export function ReplyStrip(props: r<ReplyStripProps>) {
  const theme = useTheme();
  const motion = useEmergence(props.leaving === true, props.onRise);
  const content = (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row {...props} />
      </View>
      <IconButton
        icon="close"
        emphasis="tertiary"
        size="small"
        accessibilityLabel={props.closeLabel}
        onPress={props.onClose}
      />
    </View>
  );
  return (
    <Animated.View
      onLayout={motion.measure}
      pointerEvents={props.leaving === true ? "none" : "auto"}
      style={[motion.style, motion.leavingStyle]}
    >
      {theme.platform === "ios" ? (
        <GlassStrip {...props} />
      ) : (
        <View
          style={{
            borderRadius: COMPOSER.android.stripRadius,
            overflow: "hidden",
            backgroundColor: theme.color.surface.screen.inset,
          }}
        >
          {content}
        </View>
      )}
    </Animated.View>
  );
}
