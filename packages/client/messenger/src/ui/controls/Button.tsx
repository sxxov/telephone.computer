import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import type { IconName } from "../icons";
import { useLayout } from "../primitives/layout";
import type { ActionTone, Emphasis, Layout } from "../primitives/vocabulary";

/** `large` is a screen's bottom action, `medium` a button in content, `small` one in a row. */
type ButtonSize = "small" | "medium" | "large";

export type ButtonProps = {
  label: string;
  onPress: () => void;
  /** `secondary` by default; a screen's one `primary` is drawn prominent (§0 R-3, R-4). */
  emphasis?: Emphasis;
  tone?: ActionTone;
  size?: ButtonSize;
  /** A glyph before the label. */
  icon?: IconName;
  /** Its action is running: a spinner in place of the label, no press. */
  busy?: boolean;
  disabled?: boolean;
  /** What a screen reader says when the label is not enough: "Revoke iPhone 17". */
  accessibilityLabel?: string;
  layout?: Layout;
};

/**
 * One button for every emphasis, tone and size, on both platforms. Stub: it
 * draws today's primary and secondary buttons; UL-11 draws the glass and M3
 * Expressive family with icons, sizes and busy. A disabled button looks as
 * today's buttons do, which differ; UL-10's Touchable owns one disabled look.
 */
export function Button(props: r<ButtonProps>) {
  const layout = useLayout(props.layout);
  const disabled = props.disabled === true || props.busy === true;
  const emphasis = props.emphasis ?? "secondary";
  if (emphasis === "primary" && props.tone !== "destructive")
    return (
      <PrimaryButton
        label={props.label}
        onPress={props.onPress}
        disabled={disabled}
        layout={layout}
        size={props.size === "large" ? "medium" : "small"}
      />
    );
  return (
    <SecondaryButton
      label={props.label}
      onPress={props.onPress}
      variant={emphasis === "tertiary" ? "text" : "glass"}
      destructive={props.tone === "destructive"}
      disabled={disabled}
      layout={layout}
    />
  );
}
