import { useTheme } from "../../../../ui/theme/useTheme";
import { AndroidRow } from "./FormRowAndroid";
import { IosRow } from "./FormRowIos";
import type { FormRowProps } from "./rows";

/**
 * One row of a native form (C132): a SwiftUI button row in a `Form` section on
 * iOS, a Material 3 `ListItem` in the list on Android. Rows are drawn by the
 * platform and take its press state, text size and appearance.
 */
export function FormRow(props: r<FormRowProps>) {
  return useTheme().platform === "ios" ? (
    <IosRow {...props} />
  ) : (
    <AndroidRow {...props} />
  );
}
