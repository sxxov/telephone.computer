import {
  Button as FilledButton,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { Stack } from "expo-router";
import { useEffect, useState, type ReactElement } from "react";
import type { ImageSourcePropType } from "react-native";
import { ICONS, type IconName } from "../../icons";
import { nativeSymbolOf, useGlyphSize, warmNativeSymbols } from "../../symbols";
import type { GlyphSize } from "../../theme/glyph";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";

/**
 * The back rule (§0 R-8), for the route options of a page with a large title:
 * on iOS the system back is the chevron alone, without the previous page's
 * title, at the system size. Android's top app bar draws its back arrow
 * alone already, and a page with a centred title keeps the system back.
 */
export const LARGE_TITLE_BACK = {
  ios: { headerBackButtonDisplayMode: "minimal" },
  android: {},
} as const;

type BarItem = {
  /** What a screen reader says: the button is an icon, so its label is never drawn. */
  label: string;
  icon: IconName;
  onPress: () => void;
};

/**
 * The images of several bar symbols, and the size they are drawn at (`size`,
 * the `iconButton` role's at the text size now: what a Compose `Icon` of the
 * bar takes).
 */
export type BarSymbols = ((name: IconName) => ImageSourcePropType | null) & {
  readonly size: GlyphSize;
};

/**
 * The Android images of several bar symbols, for a bar whose buttons come
 * from a list (`useBarActions`): each is drawn once, in the label colour, at
 * the bar's size, and the bar draws again when the last one is ready. A name
 * reads null until its image is drawn, and always on iOS, where the system
 * draws the SF Symbol.
 */
export function useBarSymbols(names: readonly IconName[]): BarSymbols {
  const theme = useTheme();
  const color = theme.color.text.primary;
  const size = useGlyphSize("iconButton");
  const [, redraw] = useState(0);
  const key = names.join(" ");
  useEffect(() => {
    let live = true;
    void warmNativeSymbols(
      key === "" ? [] : (key.split(" ") as IconName[]),
      size,
      color,
    ).then(() => {
      if (live) redraw((count: number) => count + 1);
    });
    return () => {
      live = false;
    };
  }, [key, size, color]);
  return Object.assign(
    (name: IconName) => nativeSymbolOf(name, size, color).android,
    { size },
  );
}

/**
 * A symbol bar button for a caller that draws several (`useBarActions`), with
 * the image `useBarSymbols` gives on Android: null there until it is drawn.
 */
export function barSymbolButton(
  platform: Theme["platform"],
  item: r<BarItem & { disabled?: boolean }>,
  android: r<ImageSourcePropType> | null,
): ReactElement | null {
  // The router reads the drawn symbol and never writes it; `r<>` only marks it readonly here.
  const icon =
    platform === "ios"
      ? ICONS[item.icon].ios
      : (android as ImageSourcePropType | null);
  if (icon === null) return null;
  return (
    <Stack.Toolbar.Button
      key={item.label}
      icon={icon}
      accessibilityLabel={item.label}
      disabled={item.disabled === true}
      onPress={item.onPress}
    />
  );
}

type BarTextItem = {
  /** The word the button shows and a screen reader says: "Skip", "Not now", "Done". */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /**
   * The bar's one primary action (Done, Save; ui.md 6.4): the system's
   * prominent bar button tinted with the accent on iOS (not the system
   * blue, AD0-46), a filled button in the accent on Android.
   */
  prominent?: boolean;
};

/** The same text bar button, for a caller that draws several from one theme (`useBarActions`). */
export function barTextButton(
  theme: r<Pick<Theme, "platform" | "color">>,
  item: r<BarTextItem>,
): ReactElement {
  const { platform, color } = theme;
  const disabled = item.disabled === true;
  const prominent = item.prominent === true;
  if (platform === "ios")
    return (
      <Stack.Toolbar.Button
        key={item.label}
        accessibilityLabel={item.label}
        disabled={disabled}
        onPress={item.onPress}
        // The prominent button in the accent with its own ink, never the system blue (AD0-46).
        {...(prominent
          ? {
              variant: "prominent" as const,
              tintColor: color.accent.fill,
              style: { color: color.text.onAccent },
            }
          : {})}
      >
        {item.label}
      </Stack.Toolbar.Button>
    );
  const Variant = prominent ? FilledButton : TextButton;
  return (
    <Variant
      key={item.label}
      onClick={item.onPress}
      enabled={!disabled}
      colors={{
        containerColor: prominent ? color.accent.fill : "transparent",
        contentColor: prominent ? color.text.onAccent : color.accent.fill,
        ...(prominent ? {} : { disabledContainerColor: "transparent" }),
        disabledContentColor: color.text.disabled,
      }}
    >
      <ComposeText maxLines={1}>{item.label}</ComposeText>
    </Variant>
  );
}
