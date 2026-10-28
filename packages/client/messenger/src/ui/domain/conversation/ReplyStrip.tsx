import { useEffect, useRef, useState } from "react";
import { Animated, View, type LayoutChangeEvent } from "react-native";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { IconButton } from "../../controls/IconButton";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { COMPOSER } from "../../theme/composer";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { useTheme } from "../../theme/useTheme";
import { ReplyStripIos } from "./parts/ReplyStripIos";
import {
  Clone,
  Pressing,
  QuoteBar,
  useRowBox,
  type ReplyStripProps,
} from "./parts/ReplyStripParts";

export type { ReplyStripProps } from "./parts/ReplyStripParts";

/** How long the strip takes to go back into the field: the effects spring settles in about this. */
const EXIT_MS = 160;

/**
 * The suggestions' count in a capsule: the number alone, no decoration
 * (AD0-49, AD0-33). Android: the number alone in the secondary tone. iOS draws its chip as a
 * glass shape of the strip's own container (`GlassCount`), never an app fill.
 */
function Count(props: r<{ count: number }>) {
  if (props.count <= 0) return null;
  // Text in the secondary tone: a filled disc of the accent was the same fill and shape as Send beside it, a second primary button (Android).
  return (
    <View accessible={false}>
      <Text textStyle="caption" strong tone="secondary">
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
  return theme.platform === "ios" ? (
    <ReplyStripIos {...props} />
  ) : (
    <ReplyStripAndroid {...props} />
  );
}

/** Android: a row of the field's tonal fill, rising out of the field on the spatial spring with the timeline's room (`useEmergence`). */
function ReplyStripAndroid(props: r<ReplyStripProps>) {
  const theme = useTheme();
  const motion = useEmergence(props.leaving === true, props.onRise);
  return (
    <Animated.View
      onLayout={motion.measure}
      pointerEvents={props.leaving === true ? "none" : "auto"}
      style={[motion.style, motion.leavingStyle]}
    >
      <View
        style={{
          borderRadius: COMPOSER.android.stripRadius,
          overflow: "hidden",
          backgroundColor: theme.color.surface.conversation.quiet,
        }}
      >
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
      </View>
    </Animated.View>
  );
}
