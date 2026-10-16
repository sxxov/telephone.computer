import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";

/** One group of the settings list, set apart from the one above by the screen's rhythm. */
export function Block(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return <View style={{ marginTop: theme.space.xl }}>{props.children}</View>;
}
