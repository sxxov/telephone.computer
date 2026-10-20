import { useTheme } from "../theme/useTheme";
import { AndroidContentRow } from "./ContentRowAndroid";
import { IosContentRow } from "./ContentRowIos";
import type { NativeRowProps } from "./contentRow";

/** The native row renderer of the platform: SwiftUI's on iOS, Compose's on Android. */
export function NativeRow(props: r<NativeRowProps>) {
  return useTheme().platform === "ios" ? (
    <IosContentRow {...props} />
  ) : (
    <AndroidContentRow {...props} />
  );
}
