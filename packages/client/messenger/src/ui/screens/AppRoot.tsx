import { useEffect, type ReactNode } from "react";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DialogHost, SnackbarHost } from "../overlays";
import { View } from "react-native";
import { firstRouteOrTimeout, holdSplashUntil } from "../splash";
import {
  BAR_SYMBOLS,
  loadSymbolFont,
  useGlyphSize,
  warmNativeSymbols,
} from "../symbols";
import type { IconName } from "../icons";
import { selectTheme, type Scheme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/**
 * Keeps the splash up until the icon font is loaded, so Android draws its
 * icons from the first frame instead of popping them in as rows mount. A
 * failure is reported to `report`, and the splash hides anyway. Call it once,
 * at module scope in the root layout: expo-router asks the splash to stay up
 * only after its entry has run, so the hold is in place before its own.
 */
export function holdSplashForIcons(report: (error: unknown) => void): void {
  void holdSplashUntil(
    Promise.all([loadSymbolFont(), firstRouteOrTimeout()]),
    report,
  );
}

/** The symbols a native row draws at its end: the disclosure chevron. */
const ROW_SYMBOLS: readonly IconName[] = ["forward"];

/** The two appearances the app draws in. */
const APPEARANCES: readonly Scheme[] = ["light", "dark"];

/**
 * The symbols bars, toolbars and native rows draw, drawn once at start (Android): the bar's in the bar's colour, a
 * row's disclosure chevron in the row's quiet one, so the first bar and the first row find theirs drawn. A row
 * that mounts before its chevron is drawn keeps none for the rest of its life ("Link a chat app" on Settings, AD2-8).
 */
function WarmBarSymbols() {
  const theme = useTheme();
  const size = useGlyphSize("iconButton");
  const rowSize = useGlyphSize("row");
  // Both appearances' colours, so the first bar and row after the system switches between light and dark find theirs drawn (a row's chevron came a frame late).
  const colors = APPEARANCES.map((scheme: Scheme) => {
    const { color } = selectTheme(theme.platform, scheme);
    return { bar: color.text.primary, quiet: color.text.secondary };
  });
  const bars = colors.map((pair) => pair.bar).join("|");
  const quiets = colors.map((pair) => pair.quiet).join("|");
  useEffect(() => {
    for (const bar of bars.split("|"))
      void warmNativeSymbols(BAR_SYMBOLS, size, bar);
  }, [size, bars]);
  useEffect(() => {
    for (const quiet of quiets.split("|"))
      void warmNativeSymbols(ROW_SYMBOLS, rowSize, quiet);
  }, [rowSize, quiets]);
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
  const theme = useTheme();
  return (
    <SafeAreaProvider>
      {/* The page's tone under everything: before a route has drawn, the window is the page, never bare white or black. */}
      <View style={{ flex: 1, backgroundColor: theme.color.surface.plain }}>
        <WarmBarSymbols />
        <KeyboardProvider>{props.children}</KeyboardProvider>
        <DialogHost />
        <SnackbarHost />
      </View>
    </SafeAreaProvider>
  );
}
