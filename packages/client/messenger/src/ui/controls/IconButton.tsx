import { GlassIconButton } from "../components/GlassIconButton";
import type { IconName } from "../icons";
import { useLayout } from "../primitives/layout";
import type { ActionTone, Emphasis, Layout } from "../primitives/vocabulary";

export type IconButtonProps = {
  icon: IconName;
  /** Required: the button shows no words, so this is all a screen reader has. */
  accessibilityLabel: string;
  onPress: () => void;
  /** `primary` is filled (Send), `secondary` glass or tonal (the default), `tertiary` the glyph alone. */
  emphasis?: Emphasis;
  tone?: ActionTone;
  size?: "small" | "medium";
  busy?: boolean;
  disabled?: boolean;
  layout?: Layout;
};

/**
 * A button that is a glyph. Stub: today's glass icon button; UL-11 draws
 * every emphasis and tone, and UL-14 adds its menu form. Disabled looks as
 * today's icon button does until UL-10's Touchable owns one disabled look.
 */
export function IconButton(props: r<IconButtonProps>) {
  const layout = useLayout(props.layout);
  return (
    <GlassIconButton
      label={props.accessibilityLabel}
      icon={props.icon}
      onPress={props.onPress}
      size={props.size === "small" ? "small" : "regular"}
      disabled={props.disabled === true || props.busy === true}
      layout={layout}
    />
  );
}
