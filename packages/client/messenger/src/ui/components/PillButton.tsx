import {
  Button as ComposeButton,
  FilledTonalButton,
  Icon as ComposeIcon,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { padding as composePadding } from "@expo/ui/jetpack-compose/modifiers";
import {
  Button as SwiftButton,
  HStack,
  Image,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  padding,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { IconName } from "../icons";
import type { TokenName } from "../theme/theme";
import { disabledColors } from "../theme/states";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { iosHitArea } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";
import { useNativeSymbol } from "../symbols";

/** The glyph beside a small button's label. */
const GLYPH = 14;

export type PillButtonProps = {
  label: string;
  onPress: () => void;
  icon?: IconName;
  /**
   * `pill`: a small capsule with a faint tint, for an action inside a row
   * ("+ Link"). `text`: a plain tint label, for a quiet action under content
   * ("Copy code", "Get a new code"). `filled`: the same capsule in the full
   * tint, for the one action of a field or row ("Refine").
   */
  variant?: "pill" | "text" | "filled";
  /** What a screen reader says, when it needs more than the label: "Link WhatsApp". */
  accessibilityLabel?: string;
  disabled?: boolean;
  layout?: Layout | undefined;
};

/** The token of the label and glyph on the button's own fill. */
function contentToken(props: r<PillButtonProps>): TokenName {
  if (props.disabled === true) return "disabledForeground";
  if (props.variant === "text") return "primary";
  return props.variant === "filled" ? "primaryForeground" : "accentForeground";
}

function AndroidPill(props: r<PillButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const variant = props.variant ?? "pill";
  const disabled = props.disabled === true;
  const ink = contentToken(props);
  const symbol = useNativeSymbol(props.icon ?? "add", GLYPH, ink);
  const colors = {
    containerColor: variant === "filled" ? tokens.primary : tokens.accent,
    contentColor: tokens[ink],
    // One disabled look (DC-30): a text pill keeps no container when disabled.
    ...disabledColors(theme.color, variant === "text" ? "none" : "filled"),
  };
  const content = (
    <>
      {props.icon !== undefined && symbol.android !== null && (
        <ComposeIcon
          source={symbol.android}
          size={GLYPH}
          modifiers={[composePadding(0, 0, theme.space.xs, 0)]}
        />
      )}
      <ComposeText maxLines={1} overflow="ellipsis">
        {props.label}
      </ComposeText>
    </>
  );
  const common = {
    onClick: props.onPress,
    enabled: !disabled,
    colors,
  };
  return (
    <NativeHost
      layout={props.layout}
      minHeight={theme.size.hit}
      matchContents={{ horizontal: true }}
    >
      {variant === "text" ? (
        <TextButton {...common}>{content}</TextButton>
      ) : variant === "filled" ? (
        <ComposeButton {...common}>{content}</ComposeButton>
      ) : (
        <FilledTonalButton {...common}>{content}</FilledTonalButton>
      )}
    </NativeHost>
  );
}

function IosPill(props: r<PillButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const variant = props.variant ?? "pill";
  const text = variant === "text";
  const disabled = props.disabled === true;
  const symbol = useNativeSymbol(
    props.icon ?? "add",
    GLYPH,
    contentToken(props),
  );
  const ink = disabled
    ? tokens.disabledForeground
    : variant === "filled"
      ? tokens.primaryForeground
      : tokens.primary;
  return (
    <NativeHost layout={props.layout} matchContents>
      <SwiftButton
        onPress={props.onPress}
        modifiers={[
          buttonStyle(
            text
              ? "borderless"
              : variant === "filled"
                ? "borderedProminent"
                : "bordered",
          ),
          ...(text ? [] : [buttonBorderShape("capsule")]),
          controlSize(text ? "regular" : "small"),
          tint(tokens.primary),
          disabledModifier(disabled),
          accessibilityLabel(props.accessibilityLabel ?? props.label),
          // A small capsule is less than 44 pt; a text button has no capsule, so its label's frame is the touch area.
          ...(text ? [] : iosHitArea(theme.size.hit, props.onPress, !disabled)),
        ]}
      >
        <HStack
          spacing={theme.space.xs}
          modifiers={
            text
              ? [
                  padding({ horizontal: theme.space.sm }),
                  frame({ minHeight: theme.size.hit }),
                ]
              : []
          }
        >
          {props.icon !== undefined && (
            <Image
              systemName={symbol.ios}
              modifiers={[
                font({ size: GLYPH, weight: "semibold" }),
                foregroundStyle(ink),
              ]}
            />
          )}
          <SwiftText
            modifiers={[
              font({ textStyle: "subheadline", weight: "semibold" }),
              foregroundStyle(ink),
            ]}
          >
            {props.label}
          </SwiftText>
        </HStack>
      </SwiftButton>
    </NativeHost>
  );
}

/**
 * A small action: a system bordered capsule on iOS (prominent for `filled`,
 * borderless for `text`), Material 3's tonal, filled and text buttons on
 * Android. Both keep the platform minimum touch area (44 pt, 48 dp). It takes
 * the width of its label.
 *
 * @deprecated Replaced by the kit's `Button` with `size="small"` and its `icon` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function PillButton(props: r<PillButtonProps>) {
  const theme = useTheme();
  return theme.platform === "android" ? (
    <AndroidPill {...props} />
  ) : (
    <IosPill {...props} />
  );
}
