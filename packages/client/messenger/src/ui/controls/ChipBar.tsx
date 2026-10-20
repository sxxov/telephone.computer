import { ScrollView } from "react-native";
import type { IconName } from "../icons";
import { Stack } from "../primitives/Stack";
import { Chip } from "./Chip";

/** One pill of the bar. */
type ChipBarItem = { key: string; label: string; icon?: IconName };

export type ChipBarProps = {
  items: readonly ChipBarItem[];
  /** The key of the chosen pill. */
  selected: string;
  onChange: (key: string) => void;
  /** The add button, drawn as the last pill (§0 R-7). */
  add?: { label: string; onPress: () => void };
  /** Names the group for a screen reader: "Spaces". */
  accessibilityLabel: string;
};

/**
 * Filters as a horizontally scrolling row of pills, the add button last.
 * Stub: kit chips in a scroll view; UL-11 draws one glass container on iOS
 * and Compose filter chips on Android.
 */
export function ChipBar(props: r<ChipBarProps>) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={props.accessibilityLabel}
    >
      <Stack direction="horizontal" gap="item" align="center">
        {props.items.map((item: r<ChipBarItem>) => (
          <Chip
            key={item.key}
            label={item.label}
            {...(item.icon === undefined ? {} : { icon: item.icon })}
            selected={item.key === props.selected}
            onPress={() => props.onChange(item.key)}
          />
        ))}
        {props.add === undefined ? null : (
          <Chip
            label={props.add.label}
            icon="add"
            onPress={props.add.onPress}
          />
        )}
      </Stack>
    </ScrollView>
  );
}
