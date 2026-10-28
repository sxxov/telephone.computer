import { LoadingIndicator } from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { ProgressView } from "@expo/ui/swift-ui";
import {
  controlSize,
  progressViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { View, useWindowDimensions } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { NativeHost } from "../primitives/NativeHost";
import { useLayout } from "../primitives/layout";
import { Text } from "../primitives/Text";
import type { Layout } from "../primitives/vocabulary";
import { grow } from "../theme/glyph";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";
import { useLoaderVisible } from "./useLoaderVisible";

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
 * The native indicator: iOS's spinner, and on Android M3 Expressive's loading
 * indicator (the morphing shape) at both sizes, in the secondary tone of the
 * words beside it, so its ink is no heavier than their stems (T15). iOS's is the
 * system's own grey. It draws its own motion.
 */
function Indicator(props: r<{ size: SpinnerSize }>) {
  const theme = useTheme();
  const roles = marks(theme).spinner;
  const box = roles[props.size];
  const ink = theme.color.text.secondary;
  return (
    <View {...HIDDEN}>
      <NativeHost size={{ width: box, height: box }}>
        {theme.platform === "ios" ? (
          <ProgressView
            modifiers={[
              progressViewStyle("circular"),
              controlSize(props.size === "large" ? "large" : "small"),
              tint(ink),
            ]}
          />
        ) : (
          <LoadingIndicator color={ink} modifiers={[composeSize(box, box)]} />
        )}
      </NativeHost>
    </View>
  );
}

/**
 * Waiting for something that cannot be measured, with the words that say
 * what: the small indicator beside them (under a list, in a row), or the
 * large one above them, alone on a page. One element for a screen reader, a
 * busy progress bar named by the words. Drawn at once: the `Spinner` of a wait
 * that may be quick is `Spinner`, which holds this back by the loader's rule.
 */
export function SpinnerView(props: r<SpinnerProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const { fontScale } = useWindowDimensions();
  const size = props.size ?? "small";
  const large = size === "large";
  const start = props.align === "start";
  const room = marks(theme).spinnerLarge;
  // The caption's own line at the text size now: the small indicator takes that height, not its box's, so a row with a spinner is as tall as the same row with words (T2); and the large one's label lead and trail, measured at the default size, grow with the label.
  const caption = theme.textStyle.supporting.rn;
  const line = grow(
    theme,
    caption.lineHeight,
    caption.maxFontSizeMultiplier,
    fontScale,
  );
  const growth =
    grow(theme, caption.fontSize, caption.maxFontSizeMultiplier, fontScale) /
    caption.fontSize;
  const lead = room.labelLead * growth;
  const trail = room.labelTrail * growth;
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
          gap: large ? 0 : theme.layout.item,
          // The large one keeps equal room above its ink and below its label, idle or not (the room is part of the layout).
          ...(large
            ? {
                paddingTop: room.room - room.inkSlack,
                paddingBottom: room.room - trail,
              }
            : {}),
        },
        placement,
      ]}
    >
      {large ? (
        <Indicator size={size} />
      ) : (
        <View style={{ height: line, justifyContent: "center" }}>
          <Indicator size={size} />
        </View>
      )}
      <View
        style={
          large
            ? { marginTop: room.inkToCap - room.inkSlack - lead }
            : undefined
        }
      >
        <Text
          textStyle="supporting"
          tone="secondary"
          align={start ? "start" : "center"}
        >
          {props.label}
        </Text>
      </View>
    </View>
  );
}

/**
 * A spinner for a wait that starts when it is drawn (a list's last line, an
 * empty state, an action's status line), inside the loader's 300 ms gate
 * (C146, `useLoaderVisible`): not drawn until the wait has lasted 300 ms, and
 * once up not hidden before 500 ms, so a quick answer never flashes it. It
 * keeps its room whether or not it shows, so its coming moves nothing. A
 * region whose wait is a flag that comes and goes passes it to `Loader`.
 */
export function Spinner(props: r<SpinnerProps>) {
  const visible = useLoaderVisible(true);
  return (
    <View style={{ opacity: visible ? 1 : 0 }} {...(visible ? {} : HIDDEN)}>
      <SpinnerView {...props} />
    </View>
  );
}
