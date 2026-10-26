import {
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../../theme/useTheme";
import type { Layout } from "../../primitives/placement";
import { NativeHost } from "../../primitives/NativeHost";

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
 * Two or three choices side by side, one selected: the system segmented
 * picker on iOS (its sliding thumb and its glass), Material 3's single-choice
 * segmented button row on Android. Each option's key is its tag.
 */
export function SegmentedControl(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  const { color } = theme;
  if (theme.platform === "android")
    return (
      <NativeHost layout={props.layout} minHeight={theme.size.hit}>
        <SingleChoiceSegmentedButtonRow
          modifiers={[
            fillMaxWidth(),
            semantics({ contentDescription: props.label }),
          ]}
        >
          {props.options.map((option: r<SegmentOption>) => (
            <SegmentedButton
              key={option.key}
              selected={option.key === props.selected}
              onClick={() => props.onSelect(option.key)}
              colors={{
                activeContainerColor: color.surface.screen.inset,
                activeContentColor: color.text.primary,
                inactiveContentColor: color.text.primary,
                activeBorderColor: color.line.separator,
                inactiveBorderColor: color.line.separator,
              }}
            >
              <SegmentedButton.Label>
                <ComposeText maxLines={1} overflow="ellipsis">
                  {option.label}
                </ComposeText>
              </SegmentedButton.Label>
            </SegmentedButton>
          ))}
        </SingleChoiceSegmentedButtonRow>
      </NativeHost>
    );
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
