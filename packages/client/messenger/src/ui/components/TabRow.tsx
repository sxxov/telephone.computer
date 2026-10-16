import { Pressable, View } from "react-native";
import { HIT_TARGET } from "../theme/scale";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The indicator's thickness and how far it sits above the row's bottom edge. */
const INDICATOR = 3;
const INDICATOR_BOTTOM = 3;

// Written out readonly rather than as r<…>, which cannot wrap the generic key.
export type TabRowProps<Key extends string> = {
  /** Names the set for screen readers: "Search scope". */
  readonly label: string;
  readonly tabs: readonly { readonly key: Key; readonly label: string }[];
  readonly selected: Key;
  readonly onSelect: (key: Key) => void;
  readonly layout?: r<Layout> | undefined;
};

/**
 * A row of plain text tabs (no box, no pill): the selected one is tint and
 * semibold with a 3 pt tint bar under it, the others use the secondary
 * label. Each tab is a 44 pt target. Material text tabs on Android.
 */
export function TabRow<Key extends string>(props: TabRowProps<Key>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={props.label}
      style={[{ flexDirection: "row", alignItems: "center" }, props.layout]}
    >
      {props.tabs.map((tab: { readonly key: Key; readonly label: string }) => {
        const selected = tab.key === props.selected;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(tab.key)}
            {...pressFeedback(theme, {
              minHeight: HIT_TARGET,
              paddingHorizontal: theme.space.md,
              justifyContent: "center",
            })}
          >
            <Text
              role={ios ? "body" : "tab"}
              strong={selected && ios}
              color={selected ? "tint" : "labelSecondary"}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
            {selected && (
              <View
                {...HIDDEN}
                style={{
                  position: "absolute",
                  left: theme.space.md,
                  right: theme.space.md,
                  bottom: INDICATOR_BOTTOM,
                  height: INDICATOR,
                  borderRadius: 2,
                  backgroundColor: theme.colors.tint,
                }}
              />
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
