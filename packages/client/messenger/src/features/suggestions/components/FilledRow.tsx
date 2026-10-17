import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";

/**
 * A filled row of the reply sheet: the sheet is the platform's own glass, so
 * what sits in it (the real reply, the suggestions, their status, the refine
 * row) is a fill with the card's radius, never glass of its own.
 */
export function FilledRow(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        borderRadius: theme.radius.card,
        overflow: "hidden",
        backgroundColor: theme.tokens.muted,
      }}
    >
      {props.children}
    </View>
  );
}
