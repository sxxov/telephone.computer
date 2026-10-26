import {
  Button as FilledButton,
  CircularProgressIndicator,
  FilledTonalButton,
  Icon as ComposeIcon,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  defaultMinSize,
  fillMaxWidth,
  padding,
  semantics,
  size as composeSize,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  ButtonView,
  type ExpressiveSize,
} from "../../../../modules/material-expressive";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { androidColor } from "../../primitives/nativeModifiers";
import { useNativeSymbol } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import {
  labelStyleOf,
  materialColors,
  useModuleIcon,
  type ButtonLook,
  type ButtonSize,
} from "../look";

/** M3 Expressive's button size for each kit size: XS (32 dp) in a row, S (40) in content, M (56) at the bottom. */
const EXPRESSIVE: Record<ButtonSize, ExpressiveSize> = {
  small: "xsmall",
  medium: "small",
  large: "medium",
};

/** Material's variant for each emphasis: filled, tonal and text. */
const VARIANT = {
  primary: "filled",
  secondary: "tonal",
  tertiary: "text",
} as const;

/**
 * The side padding of each size, from the Expressive button tokens (XS 12,
 * S 16, M 24 dp), for the buttons the module cannot draw yet.
 */
function sidePadding(theme: r<Theme>, size: ButtonSize): number {
  if (size === "small") return theme.spacing[3];
  return size === "medium" ? theme.spacing[4] : theme.spacing[6];
}

/** The glyph and label, or the spinner of a busy button, inside a Compose button. */
function ComposeLabel(props: r<{ look: ButtonLook; theme: Theme }>) {
  const { look, theme } = props;
  const glyph = theme.size.icon.buttonSmall.glyph;
  const symbol = useNativeSymbol(look.icon ?? "add", glyph, "primary");
  if (look.busy)
    return (
      <CircularProgressIndicator
        modifiers={[composeSize(glyph, glyph)]}
        {...(look.emphasis === "primary"
          ? { color: androidColor(theme.color.text.onAccent) }
          : {})}
      />
    );
  return (
    <>
      {look.icon !== undefined && symbol.android !== null && (
        <ComposeIcon
          source={symbol.android}
          size={glyph}
          modifiers={[padding(0, 0, theme.spacing[2], 0)]}
        />
      )}
      <ComposeText
        maxLines={1}
        overflow="ellipsis"
        style={nativeFont(labelStyleOf(look.size, "android"), "android")}
      >
        {look.label}
      </ComposeText>
    </>
  );
}

/**
 * The Compose button for what the module's sized button cannot draw yet: a
 * bottom action as wide as its margins, a busy button's spinner, and a
 * spoken label that differs from the words. It takes the same Expressive
 * height, padding, label style and colours.
 */
function WideOrBusyButton(props: r<{ look: ButtonLook }>) {
  const theme = useTheme();
  const { look } = props;
  const Variant =
    look.emphasis === "primary"
      ? FilledButton
      : look.emphasis === "secondary"
        ? FilledTonalButton
        : TextButton;
  const side = sidePadding(theme, look.size);
  return (
    <Variant
      onClick={look.onPress}
      enabled={!look.disabled}
      colors={materialColors(theme, look)}
      contentPadding={{ start: side, end: side }}
      modifiers={[
        defaultMinSize({ minHeight: theme.size.control.button[look.size] }),
        ...(look.size === "large" ? [fillMaxWidth()] : []),
        semantics({ contentDescription: look.accessibilityLabel }),
      ]}
    >
      <ComposeLabel look={look} theme={theme} />
    </Variant>
  );
}

/**
 * The Compose part of the Android button, for a host of its own
 * (`AndroidButton`) or a host that draws several controls (a form row):
 * M3 Expressive's filled, tonal or text button at its token size (XS, S or
 * M) from the app's Material module, with the size's padding, label style,
 * icon and pressed-shape morph.
 */
export function ComposeButtonPart(props: r<{ look: ButtonLook }>) {
  const theme = useTheme();
  const { look } = props;
  const icon = useModuleIcon(look.icon);
  // The module's button reads its label to TalkBack; a different spoken label takes the Compose button too.
  if (
    look.size === "large" ||
    look.busy ||
    look.accessibilityLabel !== look.label
  )
    return <WideOrBusyButton look={look} />;
  return (
    <ButtonView
      label={look.label}
      variant={VARIANT[look.emphasis]}
      size={EXPRESSIVE[look.size]}
      // Always a string: the view's icon is not nullable, and "" draws none (a prop left out would be set to null).
      icon={icon}
      disabled={look.disabled}
      {...materialColors(theme, look)}
      onButtonPress={look.onPress}
    />
  );
}

/**
 * The Android button in a host of its own, at least the 48 dp touch target
 * tall: as wide as its layout for the bottom action, else as wide as its label.
 */
export function AndroidButton(props: r<{ look: ButtonLook; layout: Layout }>) {
  const theme = useTheme();
  const wide = props.look.size === "large";
  return (
    <NativeHost
      layout={props.layout}
      minHeight={theme.size.hit}
      {...(wide ? {} : { matchContents: { horizontal: true } })}
    >
      <ComposeButtonPart look={props.look} />
    </NativeHost>
  );
}
