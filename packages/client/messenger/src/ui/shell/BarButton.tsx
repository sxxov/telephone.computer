import { Text as ComposeText, TextButton } from "@expo/ui/jetpack-compose";
import { Stack } from "expo-router";
import type { ReactElement } from "react";
import type { IconName } from "../icons";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../symbols";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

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

type BarTextItem = {
  /** The word the button shows and a screen reader says: "Skip", "Not now", "Done". */
  label: string;
  onPress: () => void;
  disabled?: boolean;
};

/**
 * A word as a bar button, for a `Stack.Toolbar`: the system's text bar button
 * on iOS; on Android an M3 text button in the top app bar, a Compose child of
 * the toolbar's own row, because the router's Android toolbar button draws
 * only an icon and leaves a text button out (DR-08).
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
  if (platform === "ios")
    return (
      <Stack.Toolbar.Button
        key={item.label}
        accessibilityLabel={item.label}
        disabled={disabled}
        onPress={item.onPress}
      >
        {item.label}
      </Stack.Toolbar.Button>
    );
  return (
    <TextButton
      key={item.label}
      onClick={item.onPress}
      enabled={!disabled}
      colors={{
        containerColor: "transparent",
        contentColor: tokens.primary,
        disabledContainerColor: "transparent",
        disabledContentColor: tokens.disabledForeground,
      }}
    >
      <ComposeText maxLines={1}>{item.label}</ComposeText>
    </TextButton>
  );
}
