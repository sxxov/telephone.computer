import { Icon } from "../../../../ui/components/Icon";
import { SelectMark } from "../../../../ui/components/SelectMark";
import { useTheme } from "../../../../ui/theme/useTheme";

/** The iOS selection circle's box: the size Mail and Contacts draw it at the leading edge of a row in edit mode. */
export const PICK_MARK = 24;

/**
 * The mark of a chat that can be picked, each platform's own (DR-17,
 * `88856b49`): Material 3's `Checkbox` on Android, and on iOS the selection
 * circle of a list in multi-select (`checkmark.circle.fill` in the tint when
 * picked, `circle` in the quiet colour when not), as Mail and Contacts show it
 * at the leading edge. It is decoration: the row it marks is the checkbox to a
 * screen reader and takes the tap.
 */
export function PickMark(props: r<{ checked: boolean }>) {
  const theme = useTheme();
  if (theme.platform === "android")
    return <SelectMark checked={props.checked} standalone />;
  return (
    <Icon
      name={props.checked ? "checkCircle" : "radioOff"}
      size={PICK_MARK}
      color={props.checked ? "primary" : "subtle"}
    />
  );
}
