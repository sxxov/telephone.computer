import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { GlassSurface } from "./GlassSurface";
import { hitSlopFor } from "./hit";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type SegmentOption = { key: string; label: string };

export type SegmentedControlProps = {
  /** Names the group for screen readers: "Billing period". */
  label: string;
  options: readonly SegmentOption[];
  selected: string;
  onSelect: (key: string) => void;
  layout?: Layout | undefined;
};

/** A segment's height, and the capsule's padding around the segments. */
const SEGMENT = 36;
const PAD = 4;

function Segment(
  props: r<{
    option: SegmentOption;
    selected: boolean;
    onSelect: (key: string) => void;
  }>,
) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View
      style={{
        flex: 1,
        borderRadius: SEGMENT / 2,
        backgroundColor: props.selected
          ? ios
            ? theme.colors.tint
            : theme.colors.tonal
          : "transparent",
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={props.option.label}
        accessibilityState={{ checked: props.selected }}
        hitSlop={hitSlopFor(theme, { height: SEGMENT })}
        onPress={() => props.onSelect(props.option.key)}
        {...pressFeedback(theme, {
          height: SEGMENT,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: theme.space.sm,
        })}
      >
        <Text
          role="callout"
          strong
          color={
            props.selected
              ? ios
                ? "onTint"
                : "onTonal"
              : ios
                ? "label"
                : "labelSecondary"
          }
          numberOfLines={1}
        >
          {props.option.label}
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * Two or three choices side by side, one selected: a glass capsule with the
 * chosen segment filled with the tint on iOS, a flat tonal row on Android.
 */
export function SegmentedControl(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  const row = (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={props.label}
      style={{ flexDirection: "row", gap: PAD, padding: PAD }}
    >
      {props.options.map((option: r<SegmentOption>) => (
        <Segment
          key={option.key}
          option={option}
          selected={option.key === props.selected}
          onSelect={props.onSelect}
        />
      ))}
    </View>
  );
  const radius = (SEGMENT + 2 * PAD) / 2;
  if (theme.platform === "android")
    return (
      <View
        style={[
          {
            borderRadius: radius,
            backgroundColor: theme.colors.surface,
            overflow: "hidden",
          },
          props.layout,
        ]}
      >
        {row}
      </View>
    );
  return (
    <GlassSurface radius={radius} layout={props.layout}>
      {row}
    </GlassSurface>
  );
}
