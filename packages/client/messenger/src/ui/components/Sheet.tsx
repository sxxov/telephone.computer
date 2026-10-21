import type { ReactElement } from "react";
import { View } from "react-native";
import { SheetFrame } from "../overlays/native/sheetFrame";
import { DRAG_HANDLE } from "../theme/expressive";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";

/**
 * The colour behind a sheet's content: on Android M3's surfaceContainerLow
 * (`popover`, ui.md 1.10), the colour of every sheet, never white or the page
 * colour; on iOS the system background the sheet's own material sits on.
 * A sheet route pairs it with `useBar().sheet`; `BottomSheet` takes it itself.
 */
export function sheetColor(theme: r<Theme>) {
  return theme.platform === "android"
    ? theme.tokens.popover
    : theme.tokens.backgroundList;
}

/**
 * M3's drag handle (ui.md 1.10): a 32 x 4 dp pill in onSurfaceVariant,
 * centred in a 48 dp tall area, for the top of a sheet the system draws none
 * on. The native stack's form sheet draws none on Android, so a sheet route's
 * content starts with it. iOS's sheets draw the system grabber themselves, so
 * it draws nothing there. It is decoration: the sheet is dismissed by
 * dragging, the back gesture or a tap outside.
 */
export function SheetHandle() {
  const theme = useTheme();
  if (theme.platform === "ios") return null;
  return (
    <View
      {...HIDDEN}
      style={{
        height: DRAG_HANDLE.area,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: DRAG_HANDLE.width,
          height: DRAG_HANDLE.height,
          borderRadius: DRAG_HANDLE.height / 2,
          backgroundColor: theme.tokens.mutedForeground,
        }}
      />
    </View>
  );
}

export type BottomSheetProps = {
  /** Whether the sheet is up. */
  open: boolean;
  /** The person dismissed it: a drag down, the back gesture or a tap outside. */
  onDismiss: () => void;
  /** What the sheet holds, a React Native view; it takes the height it needs. */
  children: ReactElement;
};

/**
 * A modal bottom sheet around content that draws its own margins: the kit's
 * one sheet renderer (`SheetFrame`, UL-14) fitted to its content,
 * over the modal scrim, with no heading of its own.
 *
 * @deprecated Use `Sheet`, which draws the heading, the modal surface and the
 * margins; screen cards move their callers (UL-30 removes it).
 */
export function BottomSheet(props: r<BottomSheetProps>) {
  return (
    <SheetFrame
      open={props.open}
      onDismiss={props.onDismiss}
      // Fitted to its content and resting at the system heights, as it always did.
      detents={["fit", "medium", "large"]}
    >
      {props.children}
    </SheetFrame>
  );
}
