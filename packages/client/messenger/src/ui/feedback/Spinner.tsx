import {
  CircularProgressIndicator,
  LoadingIndicator,
} from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView } from "@expo/ui/swift-ui";
import {
  controlSize,
  progressViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { NativeHost } from "../primitives/NativeHost";
import { useLayout } from "../primitives/layout";
import { Text } from "../primitives/Text";
import type { Layout } from "../primitives/vocabulary";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";

type SpinnerSize = "small" | "large";

export type SpinnerProps = {
  /** `small` (the default) beside words, `large` alone on a page. */
  size?: SpinnerSize;
  /** The words beside it, and what a screen reader says: "Reading…". */
  label: string;
  /** Where it sits in its room: `center` (the default), or `start`, on the edge of a left-aligned page's text (AD0-44). */
  align?: "start" | "center";
  layout?: Layout;
};

/**
 * The native indicator: iOS's spinner (large alone on a page), Android's
 * circular indicator beside words and M3 Expressive's loading indicator (the
 * morphing shape) alone, in the accent. It draws its own motion.
 */
function Indicator(props: r<{ size: SpinnerSize }>) {
  const theme = useTheme();
  const roles = marks(theme).spinner;
  const box = roles[props.size];
  const ink = theme.color.accent.fill;
  return (
    <View {...HIDDEN}>
      <NativeHost size={{ width: box, height: box }}>
        {theme.platform === "ios" ? (
          <ProgressView
            modifiers={[
              progressViewStyle("circular"),
              controlSize(props.size === "large" ? "large" : "regular"),
              tint(ink),
            ]}
          />
        ) : props.size === "large" ? (
          <LoadingIndicator color={ink} modifiers={[composeSize(box, box)]} />
        ) : (
          <CircularProgressIndicator
            color={ink}
            strokeWidth={roles.stroke}
            modifiers={[composeSize(box, box)]}
          />
        )}
      </NativeHost>
    </View>
  );
}

/**
 * Waiting for something that cannot be measured, with the words that say
 * what: the small indicator beside them (under a list, in a row), or the
 * large one above them, alone on a page. One element for a screen reader, a
 * busy progress bar named by the words.
 */
export function Spinner(props: r<SpinnerProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const size = props.size ?? "small";
  const large = size === "large";
  const start = props.align === "start";
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityState={{ busy: true }}
      style={[
        {
          flexDirection: large ? "column" : "row",
          alignItems: start && large ? "flex-start" : "center",
          justifyContent: start ? "flex-start" : "center",
          gap: theme.layout.item,
        },
        placement,
      ]}
    >
      <Indicator size={size} />
      <Text
        textStyle="supporting"
        tone="secondary"
        align={start ? "start" : "center"}
      >
        {props.label}
      </Text>
    </View>
  );
}
