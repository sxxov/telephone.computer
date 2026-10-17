import { Checkbox } from "@expo/ui/jetpack-compose";
import { SymbolView } from "expo-symbols";
import { View } from "react-native";
import { ICONS } from "../icons";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { NativeHost } from "./NativeHost";

/** The box the iOS checkmark sits in, and the glyph in it. */
const BOX = 24;
const GLYPH = 20;

export type SelectMarkProps = { checked: boolean };

/**
 * The mark at the end of a selectable row. iOS: the system checkmark (the SF
 * Symbol of the table) in the tint when selected, and nothing when not, as a
 * selectable list does. It is a symbol, not a native view, so a long list of
 * rows holds no host. Android: Material's `Checkbox`, in a host of its own.
 * It is decoration: the row says whether it is selected.
 */
export function SelectMark(props: r<SelectMarkProps>) {
  const theme = useTheme();
  if (theme.platform === "android")
    return (
      <View {...HIDDEN}>
        <NativeHost matchContents>
          <Checkbox
            value={props.checked}
            colors={{
              checkedColor: theme.tokens.primary,
              checkmarkColor: theme.tokens.primaryForeground,
              uncheckedColor: theme.tokens.mutedForeground,
            }}
          />
        </NativeHost>
      </View>
    );
  return (
    <View
      {...HIDDEN}
      style={{
        width: BOX,
        height: BOX,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.checked && (
        <SymbolView
          name={ICONS.check}
          size={GLYPH}
          weight="semibold"
          tintColor={theme.tokens.primary}
          style={{ width: GLYPH, height: GLYPH }}
        />
      )}
    </View>
  );
}
