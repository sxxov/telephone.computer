import { useEffect, type ReactNode } from "react";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DialogHost, SnackbarHost } from "../overlays";
import { holdSplashUntil } from "../splash";
import {
  BAR_SYMBOLS,
  loadSymbolFont,
  useGlyphSize,
  warmNativeSymbols,
} from "../symbols";
import { useTheme } from "../theme/useTheme";

/**
 * Keeps the splash up until the icon font is loaded, so Android draws its
 * icons from the first frame instead of popping them in as rows mount. A
 * failure is reported to `report`, and the splash hides anyway. Call it once,
 * at module scope in the root layout: expo-router asks the splash to stay up
 * only after its entry has run, so the hold is in place before its own.
 */
export function holdSplashForIcons(report: (error: unknown) => void): void {
  void holdSplashUntil(loadSymbolFont(), report);
}

/** The symbols bars and toolbars draw, drawn once at start (Android) in the bar's colour, so the first bar finds its icons drawn. */
function WarmBarSymbols() {
  const theme = useTheme();
  const size = useGlyphSize("iconButton");
  const color = theme.color.text.primary;
  useEffect(() => {
    void warmNativeSymbols(BAR_SYMBOLS, size, color);
  }, [size, color]);
  return null;
}

/**
 * What every route runs inside, mounted once by the root layout: safe areas,
 * the keyboard (keyboard-controller's, so the conversation's list and composer
 * follow it frame by frame), the bar symbols drawn at start, and the hosts of
 * the dialogs (searchable picks included) and snackbar any screen asks for,
 * drawn over every route. The routes are its children, inside a `ShellStack`.
 */
export function AppRoot(props: r<{ children: ReactNode }>) {
  return (
    <SafeAreaProvider>
      <WarmBarSymbols />
      <KeyboardProvider>{props.children}</KeyboardProvider>
      <DialogHost />
      <SnackbarHost />
    </SafeAreaProvider>
  );
}
