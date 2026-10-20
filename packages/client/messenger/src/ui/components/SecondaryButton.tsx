import {
  FilledTonalButton,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { Button as SwiftButton, Text as SwiftText } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";
import { disabledColors } from "../theme/states";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";

export type SecondaryButtonProps = {
  label: string;
  onPress: () => void;
  /**
   * `glass`: a capsule beside or above the primary action (the system glass
   * button on iOS, a tonal button on Android). `text`: a plain text button.
   */
  variant?: "glass" | "text";
  destructive?: boolean;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** The label's colour: the destructive token, or the tint (iOS) or the tonal foreground (Android). */
function labelColor(
  theme: r<Theme>,
  props: r<SecondaryButtonProps>,
  onFill: r<ColorValue>,
): ColorValue {
  if (props.disabled === true) return theme.tokens.disabledForeground;
  if (props.destructive === true) return theme.tokens.destructive;
  return props.variant === "text" ? theme.tokens.primary : onFill;
}

function AndroidSecondary(props: r<SecondaryButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const text = props.variant === "text";
  const disabled = props.disabled === true;
  const color = labelColor(theme, props, tokens.secondaryForeground);
  const colors = {
    // A text button has no container (M3); the tonal button is the secondary fill.
    containerColor: text ? "transparent" : tokens.secondary,
    contentColor: color,
    // One disabled look (DC-30): a text button keeps no container when disabled.
    ...disabledColors(theme.color, text ? "none" : "filled"),
  };
  const label = (
    <ComposeText maxLines={1} overflow="ellipsis">
      {props.label}
    </ComposeText>
  );
  return (
    <NativeHost
      layout={text ? { alignSelf: "center", ...props.layout } : props.layout}
      minHeight={theme.size.hit}
      {...(text ? { matchContents: { horizontal: true } } : {})}
    >
      {text ? (
        <TextButton onClick={props.onPress} enabled={!disabled} colors={colors}>
          {label}
        </TextButton>
      ) : (
        <FilledTonalButton
          onClick={props.onPress}
          enabled={!disabled}
          colors={colors}
          modifiers={[fillMaxWidth()]}
        >
          {label}
        </FilledTonalButton>
      )}
    </NativeHost>
  );
}

/**
 * The SwiftUI part of the iOS secondary button, for a host of its own
 * (`SecondaryButton`) or the host of a stack of buttons that share one glass
 * container (`ActionStack`).
 *
 * @deprecated Replaced by the kit's `Button` (or `ActionArea`, which draws the glass container) (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function SecondarySwiftButton(
  props: r<
    Pick<
      SecondaryButtonProps,
      "label" | "onPress" | "variant" | "destructive" | "disabled"
    >
  >,
) {
  const theme = useTheme();
  const text = props.variant === "text";
  const disabled = props.disabled === true;
  const color = labelColor(theme, props, theme.tokens.primary);
  return (
    <SwiftButton
      onPress={props.onPress}
      {...(props.destructive === true ? { role: "destructive" } : {})}
      modifiers={[
        buttonStyle(text ? "borderless" : "glass"),
        controlSize("large"),
        disabledModifier(disabled),
        accessibilityLabel(props.label),
      ]}
    >
      <SwiftText
        modifiers={[
          font({ textStyle: "headline" }),
          foregroundStyle(color),
          // A borderless button has no capsule, so the label's own frame is its touch area.
          ...(text
            ? [
                padding({ horizontal: theme.space.md }),
                frame({ minHeight: theme.size.hit }),
              ]
            : [frame({ maxWidth: Infinity })]),
        ]}
      >
        {props.label}
      </SwiftText>
    </SwiftButton>
  );
}

function IosSecondary(props: r<SecondaryButtonProps>) {
  const text = props.variant === "text";
  return (
    <NativeHost
      layout={text ? { alignSelf: "center", ...props.layout } : props.layout}
      matchContents={text ? true : { vertical: true }}
    >
      <SecondarySwiftButton {...props} />
    </NativeHost>
  );
}

/**
 * A quieter action than the primary one: the system glass button on iOS, or a
 * borderless text button; Material 3's tonal and text buttons on Android. A
 * glass or tonal button spans its layout; a text button takes the width of
 * its label and sits in the middle of its parent unless the layout says
 * otherwise.
 *
 * @deprecated Replaced by the kit's `Button` (`secondary` or `tertiary`) (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function SecondaryButton(props: r<SecondaryButtonProps>) {
  const theme = useTheme();
  return theme.platform === "android" ? (
    <AndroidSecondary {...props} />
  ) : (
    <IosSecondary {...props} />
  );
}
