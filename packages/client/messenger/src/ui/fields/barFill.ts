import { DynamicColorIOS, type ColorValue } from "react-native";

/**
 * The same fill as another value, for the system's search field to be told
 * again (`useBarFill` in `SearchHeaderIos`): the native bar sets its field's
 * fill only when the colour it is given changes, and the system draws its own
 * glass over that field when search starts, so the kit gives it the colour once
 * more after the system is done. The colour is wrapped as both sides of a
 * dynamic colour, which draws identically and is not the value it was.
 */
export function reapplied(color: r<ColorValue>): ColorValue {
  return DynamicColorIOS({ light: color, dark: color });
}
