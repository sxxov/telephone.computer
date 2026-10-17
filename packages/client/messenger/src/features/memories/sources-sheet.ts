import type { NativeStackNavigationOptions } from "expo-router";

/**
 * How the Sources route is presented over Search (ui.md 3.8, C132): the
 * platform's own sheet, half height or full, with the grabber on iOS, a bar
 * that carries the title and the system Close button, and no dim of our own.
 * The route holds it in one place; the screen only fills the bar.
 */
export const SOURCES_SHEET: NativeStackNavigationOptions = {
  title: "Sources",
  presentation: "formSheet",
  sheetAllowedDetents: [0.5, 1],
  sheetGrabberVisible: true,
};
