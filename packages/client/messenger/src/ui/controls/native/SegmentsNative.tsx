import {
  Row,
  Text as ComposeText,
  ToggleButton,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  semantics,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";
import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../../theme/useTheme";
import type { Layout } from "../../primitives/placement";
import { NativeHost } from "../../primitives/NativeHost";
import { useQuietFill } from "../look";

export type SegmentOption = { key: string; label: string };

export type SegmentedControlProps = {
  /** Names the group for screen readers: "Billing period". */
  label: string;
  options: readonly SegmentOption[];
  selected: string;
  onSelect: (key: string) => void;
  layout?: Layout | undefined;
};

/**
 * Android: M3 Expressive's button group (AD0-57), in place of the old
 * outlined segmented button: one toggle button per choice, side by side and
 * sharing the width, the quiet fill with the chosen one in the accent, no
 * outline; the chosen one changes shape, as Expressive's toggle buttons do.
 */
function AndroidSegments(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  const { color } = theme;
  const quiet = useQuietFill(theme);
  return (
    <NativeHost layout={props.layout} minHeight={theme.size.hit}>
      <Row
        horizontalArrangement={{ spacedBy: theme.spacing[0.5] }}
        verticalAlignment="center"
        modifiers={[
          fillMaxWidth(),
          semantics({ contentDescription: props.label }),
        ]}
      >
        {props.options.map((option: r<SegmentOption>) => (
          <ToggleButton
            key={option.key}
            checked={option.key === props.selected}
            onCheckedChange={() => props.onSelect(option.key)}
            colors={{
              containerColor: quiet,
              contentColor: color.text.primary,
              checkedContainerColor: color.accent.fill,
              checkedContentColor: color.text.onAccent,
            }}
            modifiers={[weight(1)]}
          >
            <ComposeText maxLines={1} overflow="ellipsis">
              {option.label}
            </ComposeText>
          </ToggleButton>
        ))}
      </Row>
    </NativeHost>
  );
}

/**
 * Two or three choices side by side, one selected: the system segmented
 * picker on iOS (its sliding thumb and its glass); M3 Expressive's button
 * group on Android. Each option's key is its tag.
 */
export function SegmentedControl(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  if (theme.platform === "android") return <AndroidSegments {...props} />;
  return (
    <NativeHost layout={props.layout} matchContents={{ vertical: true }}>
      <Picker
        label={props.label}
        selection={props.selected}
        onSelectionChange={(key: string) => props.onSelect(key)}
        modifiers={[pickerStyle("segmented")]}
      >
        {props.options.map((option: r<SegmentOption>) => (
          <SwiftText key={option.key} modifiers={[tag(option.key)]}>
            {option.label}
          </SwiftText>
        ))}
      </Picker>
    </NativeHost>
  );
}
