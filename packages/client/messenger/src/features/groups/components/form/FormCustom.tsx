import { RNHostView as ComposeRNHostView } from "@expo/ui/jetpack-compose";
import { RNHostView as SwiftRNHostView } from "@expo/ui/swift-ui";
import type { ReactElement } from "react";
import { useTheme } from "../../../../ui/theme/useTheme";

/**
 * A React Native view in a native form: the icon picker, whose colours and
 * glyphs no system control offers. The form hosts it at its own width and the
 * height it needs.
 */
export function FormCustom(props: r<{ children: ReactElement }>) {
  const Host =
    useTheme().platform === "ios" ? SwiftRNHostView : ComposeRNHostView;
  return <Host matchContents={{ vertical: true }}>{props.children}</Host>;
}
