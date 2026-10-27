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
import { useWindowDimensions } from "react-native";
import {
  SegmentedControlView,
  segmentedControlAvailable,
} from "../../../../modules/segmented-control";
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
 * iOS, in a build that has the app's module: the system segmented control
 * with its titles in the `tabLabel` role at the text size now on the device
 * (AD0-75), and its height growing with them. SwiftUI's own picker draws
 * every title at a fixed 13 pt, so at the larger text sizes the labels were
 * the smallest text on the page.
 */
function IosSegments(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const label = theme.textStyle.tabLabel.rn;
  // The titles grow as the role's text does, up to its own cap, and so does the control around them.
  const grown = Math.min(fontScale, label.maxFontSizeMultiplier);
  return (
    <SegmentedControlView
      segments={props.options.map((option: r<SegmentOption>) => ({
        key: option.key,
        title: option.label,
      }))}
      selected={props.selected}
      fontSize={label.fontSize * grown}
      fontWeight="semibold"
      scheme={theme.scheme}
      accessibilityLabel={props.label}
      onSegmentChosen={(event) => props.onSelect(event.nativeEvent.key)}
      style={[props.layout, { height: theme.size.control.segmented * grown }]}
    />
  );
}

/**
 * Two or three choices side by side, one selected: the system segmented
 * control on iOS (its sliding thumb and its glass; SwiftUI's picker where the
 * build has no module for the titles' size); M3 Expressive's button group on
 * Android. Each option's key is its tag.
 */
export function SegmentedControl(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  if (theme.platform === "android") return <AndroidSegments {...props} />;
  if (segmentedControlAvailable()) return <IosSegments {...props} />;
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
