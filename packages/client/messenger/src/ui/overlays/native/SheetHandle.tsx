import { View } from "react-native";
import { DRAG_HANDLE } from "../../theme/expressive";
import { useTheme } from "../../theme/useTheme";
import { HIDDEN } from "../../primitives/a11y";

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
          backgroundColor: theme.color.text.secondary,
        }}
      />
    </View>
  );
}
