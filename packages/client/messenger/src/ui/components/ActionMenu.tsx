import { Children, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { GlassSurface } from "./GlassSurface";
import type { Layout } from "./layout";
import { Text } from "./Text";

export type ActionMenuProps = {
  /** Names the group for screen readers: "Message actions". */
  label: string;
  /** A small title above the rows, in the secondary label: "Memories". */
  title?: string;
  /** ActionRow elements, or any row that fills the group's width. */
  children: ReactNode;
  layout?: Layout | undefined;
};

/**
 * A group of actions on glass, as the long-press menu draws them: one rounded
 * surface whose rows are divided by hairlines inset from the sides (iOS), or a
 * Material 3 menu surface with no dividers (Android). A separate group, such as
 * a "Memories" section, is its own ActionMenu a few points below. It draws no
 * shadow or border, and it never takes the screen's touches: a screen draws
 * its own catcher behind it, so closing never needs a choice.
 */
export function ActionMenu(props: r<ActionMenuProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const rows = Children.toArray(props.children);
  return (
    <GlassSurface tone="sheet" radius={theme.radius.card} layout={props.layout}>
      <View
        accessibilityRole="menu"
        accessibilityLabel={props.label}
        style={{ paddingVertical: theme.space.xs }}
      >
        {props.title !== undefined && (
          <View
            style={{
              paddingHorizontal: theme.space.lg,
              paddingTop: theme.space.xs + 2,
              paddingBottom: 2,
            }}
          >
            <Text role="caption" color="labelSecondary" header>
              {props.title}
            </Text>
          </View>
        )}
        {rows.map((row: r<ReactNode>, index: number) => (
          <View key={index}>
            {ios && index > 0 && (
              <View
                {...HIDDEN}
                style={{
                  position: "absolute",
                  top: 0,
                  left: theme.space.lg,
                  right: theme.space.lg,
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: theme.colors.separator,
                }}
              />
            )}
            {row}
          </View>
        ))}
      </View>
    </GlassSurface>
  );
}
