import {
  Button as ComposeButton,
  Text as ComposeText,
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
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";

export type PrimaryButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/**
 * The SwiftUI part of the iOS primary button, for a host of its own
 * (`PrimaryButton`) or the host of a stack of buttons that share one glass
 * container (`ActionStack`).
 */
export function PrimarySwiftButton(
  props: r<Pick<PrimaryButtonProps, "label" | "onPress" | "disabled">>,
) {
  const { tokens } = useTheme();
  const disabled = props.disabled === true;
  return (
    <SwiftButton
      onPress={props.onPress}
      modifiers={[
        buttonStyle("glassProminent"),
        controlSize("large"),
        tint(tokens.primary),
        disabledModifier(disabled),
        accessibilityLabel(props.label),
      ]}
    >
      <SwiftText
        modifiers={[
          font({ textStyle: "headline" }),
          // The label colour is the token's own: the system's white would not read on the light accent of dark mode.
          foregroundStyle(
            disabled ? tokens.disabledForeground : tokens.primaryForeground,
          ),
          frame({ maxWidth: Infinity }),
        ]}
      >
        {props.label}
      </SwiftText>
    </SwiftButton>
  );
}

/**
 * The screen's main action: the system prominent glass button on iOS 26, in
 * the tint and as wide as its layout; a Material 3 filled button on Android.
 * The system draws the capsule, the touch response and the dimmed disabled
 * state, and sizes the button (a large control on iOS, 40 dp on Android, both
 * growing with the text), so no height is fixed here.
 */
export function PrimaryButton(props: r<PrimaryButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const disabled = props.disabled === true;
  if (theme.platform === "android")
    return (
      <NativeHost layout={props.layout} minHeight={theme.size.hit}>
        <ComposeButton
          onClick={props.onPress}
          enabled={!disabled}
          colors={{
            containerColor: tokens.primary,
            contentColor: tokens.primaryForeground,
            disabledContainerColor: tokens.disabled,
            disabledContentColor: tokens.disabledForeground,
          }}
          modifiers={[fillMaxWidth()]}
        >
          <ComposeText maxLines={1} overflow="ellipsis">
            {props.label}
          </ComposeText>
        </ComposeButton>
      </NativeHost>
    );
  return (
    <NativeHost layout={props.layout} matchContents={{ vertical: true }}>
      <PrimarySwiftButton {...props} />
    </NativeHost>
  );
}
