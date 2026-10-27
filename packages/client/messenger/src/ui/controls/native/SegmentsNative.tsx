import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions } from "react-native";
import { ConnectedButtonGroupView } from "../../../../modules/material-expressive";
import {
  SegmentedControlView,
  segmentedControlAvailable,
  segmentedControlSystemWeights,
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
 * Android: M3 Expressive's connected button group of toggle buttons (AD0-57,
 * AD1-4), from the app's Material module: one toggle button per choice, side
 * by side and sharing the width, the quiet fill with the chosen one in the
 * accent, no outline. The group's outer ends are full in every state and the
 * chosen button is full all round, so choosing one rounds it further and never
 * less, as Expressive's connected groups do.
 */
function AndroidSegments(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  const { color } = theme;
  const quiet = useQuietFill(theme);
  return (
    <NativeHost layout={props.layout} minHeight={theme.size.hit}>
      <ConnectedButtonGroupView
        segments={props.options}
        selected={props.selected}
        description={props.label}
        containerColor={quiet}
        contentColor={color.text.primary}
        selectedContainerColor={color.accent.fill}
        selectedContentColor={color.text.onAccent}
        onSegmentChosen={(event) => props.onSelect(event.nativeEvent.key)}
      />
    </NativeHost>
  );
}

/**
 * iOS, in a build that has the app's module: the system segmented control
 * with its titles in the system's own size, the `caption` role (13 pt), at the
 * text size now on the device (AD0-75), and its height growing with them. The
 * chosen title is semibold and the others regular, as the system draws them
 * (AD2-3). SwiftUI's own picker draws every title at a fixed 13 pt, so at the
 * larger text sizes the labels were the smallest text on the page.
 */
function IosSegments(props: r<SegmentedControlProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  // The system's own size and weights where the view draws them; a build before that keeps the titles it had.
  const label = (
    segmentedControlSystemWeights()
      ? theme.textStyle.caption
      : theme.textStyle.tabLabel
  ).rn;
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
