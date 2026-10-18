import { View } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { useTheme } from "../../../ui/theme/useTheme";

/** Material 3's drag handle: a 32 by 4 bar with 22 above and below it (BottomSheetDefaults.DragHandle). */
export const HANDLE = { width: 32, height: 4, around: 22 } as const;

/**
 * The drag handle at the top of a sheet the app fills itself (C137: "sheets
 * show a drag handle"), as Material 3 draws it. iOS sheets draw the system
 * grabber themselves, so a sheet route only needs this on Android (the
 * platform sheet there draws none). It is decoration, hidden from screen
 * readers: the sheet's own close or collapse control is the accessible one.
 * DR-08 can fold it into the kit with the sheets.
 */
export function DragHandle() {
  const theme = useTheme();
  return (
    <View
      {...HIDDEN}
      style={{ alignItems: "center", paddingVertical: HANDLE.around }}
    >
      <View
        style={{
          width: HANDLE.width,
          height: HANDLE.height,
          borderRadius: HANDLE.height / 2,
          backgroundColor: theme.tokens.subtle,
        }}
      />
    </View>
  );
}
