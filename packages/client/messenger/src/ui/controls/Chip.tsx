import { Chip as Pill } from "../components/Chip";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { useLayout } from "../primitives/layout";
import { Stack } from "../primitives/Stack";
import { Touchable } from "../primitives/Touchable";
import type { ActionTone, Layout } from "../primitives/vocabulary";

export type ChipProps = {
  label: string;
  icon?: IconName;
  /** A chosen filter: the accent fill (§0 R-7). */
  selected?: boolean;
  tone?: ActionTone;
  onPress?: () => void;
  /** Draws a remove mark; a screen reader says "Remove" and the label. */
  onRemove?: () => void;
  accessibilityLabel?: string;
  layout?: Layout;
};

/**
 * A pill: a filter, a removable entry or a small action. Stub: today's chip,
 * pressable; UL-11 draws the glass and M3 chips with icons and tones.
 */
export function Chip(props: r<ChipProps>) {
  const layout = useLayout(props.layout);
  const pill = (
    <Pill
      label={props.label}
      tone={props.selected === true ? "tint" : "neutral"}
      layout={layout}
      {...(props.icon === undefined
        ? {}
        : { leading: <Icon name={props.icon} size="chip" /> })}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel })}
    />
  );
  const body =
    props.onPress === undefined ? (
      pill
    ) : (
      <Touchable
        onPress={props.onPress}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
      >
        {pill}
      </Touchable>
    );
  if (props.onRemove === undefined) return body;
  return (
    <Stack direction="horizontal" align="center">
      {body}
      <Touchable
        onPress={props.onRemove}
        accessibilityLabel={`Remove ${props.label}`}
      >
        <Icon name="clear" size="chip" tone="secondary" />
      </Touchable>
    </Stack>
  );
}
