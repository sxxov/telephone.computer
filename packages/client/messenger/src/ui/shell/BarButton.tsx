import { Stack } from "expo-router";
import type { ReactElement } from "react";
import type { IconName } from "../icons";
import { BAR_SYMBOL_SIZE, useNativeSymbol } from "../symbols";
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
