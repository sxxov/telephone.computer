import { Checkbox } from "@expo/ui/jetpack-compose";
import { SymbolView } from "expo-symbols";
import { View } from "react-native";
import { ICONS } from "../icons";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";
import { NativeHost } from "./NativeHost";

/** The box the iOS checkmark sits in, and the glyph in it. */
const BOX = 24;
const GLYPH = 20;
/** Material's checkbox glyph. */
const CHECKBOX = 24;

export type SelectMarkProps = {
  checked: boolean;
  /**
   * A checkbox that is not the mark of a list row or a card: Material's own
   * `Checkbox` on Android, in a host of its own. A row's mark never is one.
   */
  standalone?: boolean;
};

/**
 * The mark at the end of a selectable row. iOS: the system checkmark (the SF
 * Symbol of the table) in the tint when selected, and nothing when not, as a
 * selectable list does. Android: the Material checkbox symbols, `check_box` in
 * the tint and `check_box_outline_blank` in the quiet colour, drawn as
 * symbols, so a long list of rows holds no host. A `standalone` mark on
 * Android is Material's `Checkbox`. It is decoration: the row says whether it
 * is selected.
 * @deprecated Use a row's `selection`, drawn by `SelectionMark` (§0 R-5). Kept for the features that import it until their screen card moves them (UL-30).
 */
export function SelectMark(props: r<SelectMarkProps>) {
  const theme = useTheme();
  if (theme.platform === "android" && props.standalone === true)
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
  if (theme.platform === "android")
    return (
      <Icon
        name={props.checked ? "checkboxOn" : "checkboxOff"}
        size={CHECKBOX}
        color={props.checked ? "primary" : "mutedForeground"}
      />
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
