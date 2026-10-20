import {
  Row,
  Text as ComposeText,
  ToggleButton,
} from "@expo/ui/jetpack-compose";
import { semantics, weight } from "@expo/ui/jetpack-compose/modifiers";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { NativeHost } from "./NativeHost";
import { SegmentedControl, type SegmentOption } from "./SegmentedControl";

/** M3 Expressive's standard button group: buttons 12 dp apart (`ButtonGroupSmallTokens`). */
const BETWEEN = 12;

export type ButtonGroupProps = {
  /** Names the group for screen readers. */
  label: string;
  options: readonly SegmentOption[];
  selected: string;
  onSelect: (key: string) => void;
  layout?: Layout | undefined;
};

/**
 * A row of buttons, one of them on: on Android M3 Expressive's button group of
 * toggle buttons, whose shape morphs from round to square as one is pressed or
 * turned on, in equal widths 12 dp apart; on iOS the system segmented picker,
 * the platform's control for the same choice.
 *
 * @deprecated Replaced by the kit's `SegmentedControl` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function ButtonGroup(props: r<ButtonGroupProps>) {
  const theme = useTheme();
  if (theme.platform === "ios") return <SegmentedControl {...props} />;
  const { tokens } = theme;
  return (
    <NativeHost
      layout={props.layout}
      matchContents={{ vertical: true }}
      minHeight={theme.size.hit}
    >
      <Row
        horizontalArrangement={{ spacedBy: BETWEEN }}
        modifiers={[semantics({ contentDescription: props.label })]}
      >
        {props.options.map((option: r<SegmentOption>) => (
          <ToggleButton
            key={option.key}
            checked={option.key === props.selected}
            onCheckedChange={() => props.onSelect(option.key)}
            colors={{
              containerColor: tokens.secondary,
              contentColor: tokens.secondaryForeground,
              checkedContainerColor: tokens.primary,
              checkedContentColor: tokens.primaryForeground,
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
