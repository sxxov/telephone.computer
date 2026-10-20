import {
  Button as FilledButton,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { Stack } from "expo-router";
import { useEffect, useState, type ReactElement } from "react";
import type { ImageSourcePropType } from "react-native";
import { ICONS, type IconName } from "../icons";
import {
  BAR_SYMBOL_SIZE,
  nativeSymbolOf,
  useNativeSymbol,
  warmNativeSymbols,
} from "../symbols";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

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
 * A button for a `Stack.Toolbar`, drawn with an NU-02 symbol: the SF Symbol on
 * iOS, the Material Symbol drawn to an image on Android (the bar's symbols are
 * drawn at start in the label colour, so the first bar finds them). The system
 * sizes the button to its own 44 pt or 48 dp target and gives it its press
 * state. Null on Android until the image is drawn: the bar draws without the
 * button for that moment, and again with it.
 *
 * It returns the element because iOS reads a toolbar's buttons from its
 * children's own props (a component that renders one would not be found).
 *
 * @deprecated Replaced by the kit's `useBarActions` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function useBarButton(item: r<BarItem>): ReactElement | null {
  const ios = useTheme().platform === "ios";
  const symbol = useNativeSymbol(item.icon, BAR_SYMBOL_SIZE, "foreground");
  const icon = ios ? symbol.ios : symbol.android;
  if (icon === null) return null;
  return (
    <Stack.Toolbar.Button
      key={item.label}
      icon={icon}
      accessibilityLabel={item.label}
      onPress={item.onPress}
    />
  );
}

/**
 * The Android images of several bar symbols, for a bar whose buttons come
 * from a list (`useBarActions`): each is drawn once, in the label colour, at
 * the bar's size, and the bar draws again when the last one is ready. A name
 * reads null until its image is drawn, and always on iOS, where the system
 * draws the SF Symbol.
 */
export function useBarSymbols(
  names: readonly IconName[],
): (name: IconName) => ImageSourcePropType | null {
  const color = useTheme().tokens.foreground;
  const [, redraw] = useState(0);
  const key = names.join(" ");
  useEffect(() => {
    let live = true;
    void warmNativeSymbols(
      key === "" ? [] : (key.split(" ") as IconName[]),
      BAR_SYMBOL_SIZE,
      color,
    ).then(() => {
      if (live) redraw((count: number) => count + 1);
    });
    return () => {
      live = false;
    };
  }, [key, color]);
  return (name: IconName) =>
    nativeSymbolOf(name, BAR_SYMBOL_SIZE, color).android;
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
   * prominent bar button on iOS, a filled button in the accent on Android.
   */
  prominent?: boolean;
};

/**
 * A word as a bar button, for a `Stack.Toolbar`: the system's text bar button
 * on iOS; on Android an M3 text button in the top app bar, a Compose child of
 * the toolbar's own row, because the router's Android toolbar button draws
 * only an icon and leaves a text button out (DR-08).
 *
 * @deprecated Replaced by the kit's `useBarActions` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function useBarTextButton(item: r<BarTextItem>): ReactElement {
  return barTextButton(useTheme(), item);
}

/** The same text bar button, for a caller that draws several from one theme (`useBarActions`). */
export function barTextButton(
  theme: r<Pick<Theme, "platform" | "tokens">>,
  item: r<BarTextItem>,
): ReactElement {
  const { platform, tokens } = theme;
  const disabled = item.disabled === true;
  const prominent = item.prominent === true;
  if (platform === "ios")
    return (
      <Stack.Toolbar.Button
        key={item.label}
        accessibilityLabel={item.label}
        disabled={disabled}
        onPress={item.onPress}
        {...(prominent ? { variant: "prominent" as const } : {})}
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
        containerColor: prominent ? tokens.primary : "transparent",
        contentColor: prominent ? tokens.primaryForeground : tokens.primary,
        ...(prominent ? {} : { disabledContainerColor: "transparent" }),
        disabledContentColor: tokens.disabledForeground,
      }}
    >
      <ComposeText maxLines={1}>{item.label}</ComposeText>
    </Variant>
  );
}
