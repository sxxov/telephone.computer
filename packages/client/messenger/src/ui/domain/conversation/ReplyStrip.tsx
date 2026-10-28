import { View, type LayoutChangeEvent } from "react-native";
import Animated from "react-native-reanimated";
import { IconButton } from "../../controls/IconButton";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { COMPOSER } from "../../theme/composer";
import { useTheme } from "../../theme/useTheme";
import { useEmergence } from "./parts/useEmergence";
import { ReplyStripIos } from "./parts/ReplyStripIos";
import {
  Clone,
  Pressing,
  QuoteBar,
  useRowBox,
  type ReplyStripProps,
} from "./parts/ReplyStripParts";

export type { ReplyStripProps } from "./parts/ReplyStripParts";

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
  const motion = useEmergence(
    props.leaving === true,
    props.dock?.room,
    props.dock?.onMeasured,
  );
  return (
    <Animated.View
      onLayout={(event: r<LayoutChangeEvent>) =>
        motion.measure(event.nativeEvent.layout.height)
      }
      pointerEvents={props.leaving === true ? "none" : "auto"}
      style={motion.style}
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
