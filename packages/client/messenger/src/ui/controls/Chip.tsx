import { useContext } from "react";
import { View } from "react-native";
import type { Layout as Placement } from "../primitives/placement";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { useLayout } from "../primitives/layout";
import { resolveSurface, SurfaceContext } from "../primitives/surfaceContext";
import { Text } from "../primitives/Text";
import type { ActionTone, Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { AndroidChip } from "./native/ChipAndroid";
import { IosChip } from "./native/ChipIos";
import { pressable, type ChipLook } from "./chipLook";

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
 * A pill that states a fact ("Yours", a source): no press, so no native
 * control; a quiet capsule drawn from the roles on both platforms, at the
 * chip height, as a list row can hold many of them. Its fill is the inset
 * tone of the surface it sits on (`SurfaceContext`), so in a sheet it takes
 * the modal pair's.
 */
function FactChip(props: r<{ look: ChipLook; layout: Placement }>) {
  const theme = useTheme();
  const { look } = props;
  const fill = resolveSurface(
    theme,
    useContext(SurfaceContext),
    "inset",
    undefined,
  ).fill;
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
          minHeight: theme.size.control.chip,
          paddingHorizontal: theme.spacing[3],
          borderRadius: theme.radius.chip,
          backgroundColor: fill,
        },
        props.layout,
      ]}
    >
      {look.icon === undefined ? null : (
        <Icon
          name={look.icon}
          size="smallButton"
          {...(look.tone === "destructive" ? { tone: "destructive" } : {})}
        />
      )}
      <Text
        textStyle="smallButton"
        {...(look.tone === "destructive" ? { tone: "destructive" } : {})}
        lines={1}
      >
        {look.label}
      </Text>
    </View>
  );
}

/**
 * A pill: a filter, a removable entry, a small action, or a fact. iOS: a
 * small Liquid Glass capsule, the chosen filter in the accent's prominent
 * glass (§0 R-3, R-7). Android: Material's filter, input and assist chips,
 * the chosen filter in the accent. A fact takes no press and is drawn
 * without a native host.
 */
export function Chip(props: r<ChipProps>) {
  const theme = useTheme();
  const layout = useLayout(props.layout);
  const look = chipLook(props);
  if (!pressable(look)) return <FactChip look={look} layout={layout} />;
  return theme.platform === "android" ? (
    <AndroidChip look={look} layout={layout} />
  ) : (
    <IosChip look={look} layout={layout} />
  );
}
