import {
  Button as ComposeButton,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  defaultMinSize,
  fillMaxWidth,
} from "@expo/ui/jetpack-compose/modifiers";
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
import { BOTTOM_ACTION } from "../theme/expressive";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";

export type PrimaryButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  layout?: Layout | undefined;
  /**
   * Android: M3 Expressive's button size. `medium` (the default, 56 dp with a
   * titleMedium label) is the screen's main action; `small` (40 dp) is a
   * button inside content. iOS draws its large control either way.
   */
  size?: "small" | "medium";
};

/** The medium button's padding beside its label. */
const MEDIUM_PADDING = 24;

/**
 * The SwiftUI part of the iOS primary button, for a host of its own
 * (`PrimaryButton`) or the host of a stack of buttons that share one glass
 * container (`ActionStack`).
 *
 * @deprecated Replaced by the kit's `Button` (or `ActionArea`, which draws the glass container) (UL-11); features move with their screen cards, and UL-30 removes it.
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
 * state, and sizes the button (a large control on iOS; on Android M3
 * Expressive's medium button, 56 dp, or the small one, 40 dp; both growing
 * with the text), so no height is fixed around the text.
 *
 * @deprecated Replaced by the kit's `Button` with `emphasis="primary"` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function PrimaryButton(props: r<PrimaryButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const disabled = props.disabled === true;
  if (theme.platform === "android") {
    const medium = props.size !== "small";
    return (
      <NativeHost
        layout={props.layout}
        minHeight={medium ? BOTTOM_ACTION.button : theme.size.hit}
      >
        <ComposeButton
          onClick={props.onPress}
          enabled={!disabled}
          colors={{
            containerColor: tokens.primary,
            contentColor: tokens.primaryForeground,
            disabledContainerColor: tokens.disabled,
            disabledContentColor: tokens.disabledForeground,
          }}
          {...(medium
            ? {
                contentPadding: {
                  start: MEDIUM_PADDING,
                  end: MEDIUM_PADDING,
                  top: theme.space.lg,
                  bottom: theme.space.lg,
                },
              }
            : {})}
          modifiers={[
            fillMaxWidth(),
            ...(medium
              ? [defaultMinSize({ minHeight: BOTTOM_ACTION.button })]
              : []),
          ]}
        >
          <ComposeText
            maxLines={1}
            overflow="ellipsis"
            {...(medium
              ? { style: { typography: "titleMedium" as const } }
              : {})}
          >
            {props.label}
          </ComposeText>
        </ComposeButton>
      </NativeHost>
    );
  }
  return (
    <NativeHost layout={props.layout} matchContents={{ vertical: true }}>
      <PrimarySwiftButton {...props} />
    </NativeHost>
  );
}
