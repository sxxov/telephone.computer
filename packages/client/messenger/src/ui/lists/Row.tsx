import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import type { ActionTone, Segment } from "../primitives/vocabulary";
import type { IconName } from "../icons";
import { Badge } from "../identity/Badge";
import type {
  RowContent,
  TrailingButton,
  TrailingChevron,
  TrailingValue,
} from "./RowContent";
import { leadingView, trailingView } from "./rowParts";
import { SelectionMark } from "./SelectionMark";

/** How tall a row is and what leads it: a chat (a large avatar, two lines), a person, or a setting. */
type RowDensity = "chat" | "contact" | "setting";

/** What sits at the row's top end and under it, in a chat or a person's row. */
type RowMeta = { time?: string; badge?: number };

/** An action a swipe across the row shows. */
type SwipeAction = {
  key: string;
  label: string;
  icon: IconName;
  tone?: ActionTone;
  onPress: () => void;
};

export type RowProps = Omit<RowContent, "trailing"> & {
  density: RowDensity;
  trailing?: TrailingValue | TrailingChevron | TrailingButton;
  meta?: RowMeta;
  /** The subtitle's lines at most. */
  lines?: 1 | 2;
  swipe?: readonly SwipeAction[];
  /** Its place in a group, for the group's corners and dividers. */
  segment?: Segment;
  onPress?: () => void;
  disabled?: boolean;
  /** By default a screen reader reads the title, the subtitle and the meta. */
  accessibilityLabel?: string;
};

/** What a screen reader says for a row by default: its title, subtitle and time. */
function spoken(props: r<RowProps>): string {
  return [props.title, props.subtitle, props.meta?.time]
    .filter((part: string | undefined) => part !== undefined)
    .join(", ");
}

/**
 * A row of a long, virtualised list. Stub: the slots in a line; UL-12 draws
 * the densities from the list tokens, the segments and the swipe actions.
 */
export function Row(props: r<RowProps>) {
  const body = (
    <Stack direction="horizontal" gap="item" align="center" padding="item">
      {props.selection === undefined ? null : (
        <SelectionMark
          kind={props.selection.kind}
          selected={props.selection.selected}
        />
      )}
      {props.leading === undefined ? null : leadingView(props.leading)}
      <Stack layout={{ flex: "fill" }}>
        <Text
          textStyle="rowTitle"
          lines={1}
          strong={props.density === "chat"}
          tone={props.tone === "destructive" ? "destructive" : "default"}
        >
          {props.title}
        </Text>
        {props.subtitle === undefined ? null : (
          <Text
            textStyle="supporting"
            tone="secondary"
            lines={props.lines ?? 1}
          >
            {props.subtitle}
          </Text>
        )}
      </Stack>
      {props.meta === undefined ? null : (
        <Stack align="end">
          {props.meta.time === undefined ? null : (
            <Text textStyle="caption" tone="secondary">
              {props.meta.time}
            </Text>
          )}
          {props.meta.badge === undefined ? null : (
            <Badge count={props.meta.badge} />
          )}
        </Stack>
      )}
      {props.trailing === undefined
        ? null
        : trailingView(props.trailing, props.title)}
    </Stack>
  );
  if (props.onPress === undefined) return body;
  return (
    <Touchable
      onPress={props.onPress}
      feedback="row"
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      accessibilityLabel={props.accessibilityLabel ?? spoken(props)}
      {...(props.selection === undefined
        ? {}
        : {
            accessibilityRole:
              props.selection.kind === "single" ? "radio" : "checkbox",
            checked: props.selection.selected,
          })}
    >
      {body}
    </Touchable>
  );
}
