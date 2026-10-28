import { Box, RNHostView } from "@expo/ui/jetpack-compose";
import {
  ButtonView,
  type ExpressiveSize,
} from "../../../../modules/material-expressive";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { useTheme } from "../../theme/useTheme";
import { PendingLabel } from "./pendingLabel";
import {
  buttonQuietFill,
  disabledColors,
  glyphRoleOf,
  materialColors,
  useModuleIcon,
  useQuietFill,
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
 * The Compose part of the Android button, for a host of its own
 * (`AndroidButton`) or a host that draws several controls (a form row):
 * M3 Expressive's filled, tonal or text button at its token size (XS, S or
 * M) from the app's Material module, with the size's padding, label style,
 * icon and pressed-shape morph. A bottom action spans its room, a busy
 * button shows its spinner, and a spoken label that differs from the words
 * is what TalkBack says. A disabled button of any emphasis draws the kit's
 * one disabled fill and label itself, so it is quieter than every enabled
 * one and opaque (AD0-112); the tonal container is the surface's inset fill.
 */
export function ComposeButtonPart(
  props: r<{ look: ButtonLook; inRow?: boolean }>,
) {
  const theme = useTheme();
  const { look } = props;
  const quiet = useQuietFill(theme);
  // A button in a row sits on the row's card, whose fill a tonal button's container is neither lighter nor darker than the same way in both looks (T14: #E2 on white, #30 on #1C, and the glyph plates' own tone): the in-row button is the extra-small outlined one, with no fill.
  const outlined = props.inRow === true && look.emphasis === "secondary";
  const { containerColor: _fill, ...ink } = materialColors(
    theme,
    look,
    buttonQuietFill(theme, look, quiet),
  );
  const icon = useModuleIcon(look.icon, glyphRoleOf(look.size, "android"));
  const button = (
    <ButtonView
      label={look.label}
      variant={outlined ? "outlined" : VARIANT[look.emphasis]}
      size={EXPRESSIVE[look.size]}
      // Always a string: the view's icon is not nullable, and "" draws none (a prop left out would be set to null).
      icon={icon}
      disabled={look.disabled}
      fillWidth={look.size === "large"}
      busy={look.busy}
      {...(look.accessibilityLabel === look.label
        ? {}
        : { description: look.accessibilityLabel })}
      {...(outlined
        ? ink
        : materialColors(theme, look, buttonQuietFill(theme, look, quiet)))}
      {...disabledColors(theme)}
      // A pending button's words are drawn clear, so it has its final frame, and their place is a shimmering slot (C146).
      {...(look.pending ? { contentColor: "transparent" } : {})}
      onButtonPress={look.onPress}
    />
  );
  if (!look.pending) return button;
  return (
    <Box contentAlignment="center">
      {button}
      <RNHostView matchContents>
        <PendingLabel look={look} />
      </RNHostView>
    </Box>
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
