import { Text as ComposeText } from "@expo/ui/jetpack-compose";
import { Text as SwiftUIText } from "@expo/ui/swift-ui";
import { font, foregroundStyle, lineLimit } from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { androidColor } from "../components/nativeModifiers";
import { nativeFont, type TypeStyleName } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import { toneColor, useControlState, type Tone } from "./tone";

type NativeTextProps = {
  textStyle: TypeStyleName;
  tone?: Tone;
  strong?: boolean;
  /** At most this many lines, the last one cut short. */
  lines?: number;
  children: string;
};

type Drawn = NativeTextProps & { strong: boolean; color: ColorValue };

/** SwiftUI: the style's text style (it grows with Dynamic Type itself) and weight. */
function SwiftUINativeText(props: r<Drawn>) {
  return (
    <SwiftUIText
      modifiers={[
        font(nativeFont(props.textStyle, "ios", { strong: props.strong })),
        foregroundStyle(props.color),
        ...(props.lines === undefined ? [] : [lineLimit(props.lines)]),
      ]}
    >
      {props.children}
    </SwiftUIText>
  );
}

/** Compose: the style's Material 3 typography and weight, in sp. */
function ComposeNativeText(props: r<Drawn>) {
  return (
    <ComposeText
      style={nativeFont(props.textStyle, "android", { strong: props.strong })}
      color={androidColor(props.color)}
      {...(props.lines === undefined
        ? {}
        : { maxLines: props.lines, overflow: "ellipsis" as const })}
    >
      {props.children}
    </ComposeText>
  );
}

/**
 * Text inside a SwiftUI or Compose host, in the same type style and colour
 * roles as React Native text (`nativeFont`), so a native control's label
 * matches the text around it. Kit only: features have no native hosts.
 */
export function NativeText(props: r<NativeTextProps>) {
  const theme = useTheme();
  const { disabled } = useControlState();
  const drawn = {
    ...props,
    strong: props.strong === true,
    color: toneColor(theme, props.tone, disabled),
  };
  return theme.platform === "ios" ? (
    <SwiftUINativeText {...drawn} />
  ) : (
    <ComposeNativeText {...drawn} />
  );
}
