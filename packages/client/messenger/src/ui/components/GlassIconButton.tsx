import {
  FilledTonalIconButton,
  Icon as ComposeIcon,
} from "@expo/ui/jetpack-compose";
import {
  semantics,
  size as composeSize,
} from "@expo/ui/jetpack-compose/modifiers";
import { Button as SwiftButton, Image } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import type { IconName } from "../icons";
import { useNativeSymbol } from "../symbols";
import type { Theme } from "../theme/theme";
import { disabledColors } from "../theme/states";
import { useTheme } from "../theme/useTheme";
import { ICON_SIZE } from "./Icon";
import type { Layout } from "./layout";
import { iosHitArea } from "./nativeModifiers";
import { NativeHost } from "./NativeHost";

/** The glyph in a 32 pt button. */
const SMALL_ICON = 16;

export type GlassIconButtonProps = {
  /** What the button does; every icon-only button has one. */
  label: string;
  onPress: () => void;
  icon?: IconName;
  size?: "regular" | "small";
  disabled?: boolean;
  layout?: Layout | undefined;
};

/**
 * The layout of a native button whose touch area is bigger than its circle:
 * the host is the touch area, and a negative margin gives the space back, so
 * the button takes the room of its circle in the row it sits in.
 */
function spaceOf(
  theme: r<Theme>,
  diameter: number,
  layout: r<Layout> | undefined,
): Layout {
  const spare = Math.max(0, theme.size.hit - diameter);
  return { ...(spare === 0 ? {} : { margin: -spare / 2 }), ...layout };
}

function AndroidIconButton(props: r<GlassIconButtonProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const small = props.size === "small";
  const diameter = small ? theme.size.iconButtonSmall : theme.size.iconButton;
  const glyph = small ? SMALL_ICON : ICON_SIZE;
  const disabled = props.disabled === true;
  const symbol = useNativeSymbol(
    props.icon ?? "more",
    glyph,
    disabled ? "disabledForeground" : "foreground",
  );
  return (
    <NativeHost
      layout={spaceOf(theme, diameter, props.layout)}
      size={{ width: theme.size.hit, height: theme.size.hit }}
      // Material's icon button grows its touch target to 48 dp; the small one is drawn under it, so its margin takes the tap.
      {...(small && !disabled
        ? { margin: { label: props.label, onPress: props.onPress } }
        : {})}
    >
      <FilledTonalIconButton
        onClick={props.onPress}
        enabled={!disabled}
        colors={{
          containerColor: tokens.secondary,
          contentColor: tokens.foreground,
          ...disabledColors(theme.color, "filled"),
        }}
        modifiers={[
          // The regular button is Material's own 40 dp container, and a size here would stop its touch target from growing.
          ...(small ? [composeSize(diameter, diameter)] : []),
          semantics({ contentDescription: props.label }),
        ]}
      >
        {symbol.android === null ? null : (
          <ComposeIcon source={symbol.android} size={glyph} />
        )}
      </FilledTonalIconButton>
    </NativeHost>
  );
}

function IosIconButton(props: r<GlassIconButtonProps>) {
  const theme = useTheme();
  const small = props.size === "small";
  const diameter = small ? theme.size.iconButtonSmall : theme.size.iconButton;
  const glyph = small ? SMALL_ICON : ICON_SIZE;
  const disabled = props.disabled === true;
  const symbol = useNativeSymbol(
    props.icon ?? "more",
    glyph,
    disabled ? "disabledForeground" : "foreground",
  );
  return (
    <NativeHost layout={spaceOf(theme, diameter, props.layout)} matchContents>
      <SwiftButton
        onPress={props.onPress}
        modifiers={[
          buttonStyle("glass"),
          buttonBorderShape("circle"),
          controlSize(small ? "small" : "regular"),
          disabledModifier(disabled),
          accessibilityLabel(props.label),
          // The regular circle is the touch minimum already; the small one sits in a 44 pt frame.
          ...(small
            ? iosHitArea(theme.size.hit, props.onPress, !disabled)
            : []),
        ]}
      >
        <Image
          systemName={symbol.ios}
          modifiers={[
            // The glyph's weight matches the semibold labels of the buttons beside it.
            font({ size: glyph, weight: "semibold" }),
            foregroundStyle(
              disabled
                ? theme.tokens.disabledForeground
                : theme.tokens.foreground,
            ),
          ]}
        />
      </SwiftButton>
    </NativeHost>
  );
}

/**
 * A round icon button: the system glass button on iOS, a tonal icon button on
 * Android. It is a 44 pt circle (48 dp touch area), or small
 * with the same touch area. The glyph is a symbol of the app's table.
 *
 * @deprecated Replaced by the kit's `IconButton` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function GlassIconButton(props: r<GlassIconButtonProps>) {
  const theme = useTheme();
  return theme.platform === "android" ? (
    <AndroidIconButton {...props} />
  ) : (
    <IosIconButton {...props} />
  );
}
