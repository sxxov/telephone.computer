import { View } from "react-native";
import type { Layout as Placement } from "../primitives/placement";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { useLayout } from "../primitives/layout";
import { Text } from "../primitives/Text";
import type { ActionTone, Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { Button } from "./Button";
import { AndroidChip } from "./native/ChipAndroid";
import { IosChip } from "./native/ChipIos";
import type { ChipLook } from "./chipLook";

export type ChipProps = {
  label: string;
  icon?: IconName;
  /** A filter's state: the chosen one takes the accent fill (§0 R-7). Left out for a pill that is not a filter. */
  selected?: boolean;
  /** `destructive` for an action that loses something: a red "Clear" (R3-58). */
  tone?: ActionTone;
  onPress?: () => void;
  /** Draws a remove mark; a screen reader says "Remove" and the label. */
  onRemove?: () => void;
  accessibilityLabel?: string;
  layout?: Layout;
};

/** A pill's look from its props. */
function chipLook(props: r<ChipProps>): ChipLook {
  return {
    label: props.label,
    icon: props.icon,
    selected: props.selected,
    tone: props.tone ?? "default",
    onPress: props.onPress,
    onRemove: props.onRemove,
    accessibilityLabel: props.accessibilityLabel ?? props.label,
  };
}

/**
 * A fact ("Yours", "Shared by Mei"): a label, not a control (AD0-7), so on
 * both platforms it has no container, nothing that a tappable pill shares:
 * its glyph and words in the secondary grey, the glyph 1em of the words.
 */
function Fact(props: r<{ look: ChipLook; layout: Placement }>) {
  const theme = useTheme();
  const { look } = props;
  const tone = look.tone === "destructive" ? "destructive" : "secondary";
  return (
    <View
      accessible
      accessibilityLabel={look.accessibilityLabel}
      style={[
        {
          alignSelf: "flex-start",
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[1],
        },
        props.layout,
      ]}
    >
      {look.icon === undefined ? null : (
        <Icon name={look.icon} size="supporting" tone={tone} />
      )}
      <Text textStyle="supporting" tone={tone} lines={1}>
        {look.label}
      </Text>
    </View>
  );
}

/**
 * A pill: a filter or a removable entry, or a fact. iOS: a Liquid Glass
 * capsule tinted with the surface's inset fill, the chosen filter the flat
 * accent (§0 R-3, R-7). Android: a full pill in the quiet fill with no
 * outline, the chosen filter in the accent. An entry's remove mark sits
 * inside it. A fact is a label with no container. A small action ("Sources",
 * "+ Add", the red "Clear") is one control on every page, the small
 * secondary `Button` (AD0-5): a pill with a press and no state draws it.
 */
export function Chip(props: r<ChipProps>) {
  const theme = useTheme();
  const layout = useLayout(props.layout);
  const look = chipLook(props);
  if (look.onPress === undefined && look.onRemove === undefined)
    return <Fact look={look} layout={layout} />;
  const action =
    look.selected === undefined && look.onRemove === undefined
      ? look.onPress
      : undefined;
  if (action !== undefined)
    return (
      <Button
        label={look.label}
        onPress={action}
        size="small"
        tone={look.tone}
        accessibilityLabel={look.accessibilityLabel}
        {...(look.icon === undefined ? {} : { icon: look.icon })}
        {...(props.layout === undefined ? {} : { layout: props.layout })}
      />
    );
  return theme.platform === "android" ? (
    <AndroidChip look={look} layout={layout} />
  ) : (
    <IosChip look={look} layout={layout} />
  );
}
