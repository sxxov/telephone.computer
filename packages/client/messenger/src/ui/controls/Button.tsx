import type { IconName } from "../icons";
import { useLayout } from "../primitives/layout";
import type { ActionTone, Emphasis, Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";
import { AndroidButton } from "./native/ButtonAndroid";
import { IosButton } from "./native/ButtonIos";
import { controlLook, type ButtonLook, type ButtonSize } from "./look";

export type ButtonProps = {
  label: string;
  onPress: () => void;
  /** `secondary` by default; a screen's one `primary` is drawn prominent (§0 R-3, R-4). */
  emphasis?: Emphasis;
  tone?: ActionTone;
  /** `medium` by default. `large` is a screen's bottom action and spans its layout; `small` sits in a row. */
  size?: ButtonSize;
  /** A glyph before the label, on both platforms ("+ Link", R3-04). */
  icon?: IconName;
  /** Its action is running: a spinner in place of the label, no press. */
  busy?: boolean;
  /**
   * Whether it applies, or what it says, is still being read (C146): the button is drawn as it will be, at its final
   * frame, with its label a shimmering slot of ink in place of its words, and takes no press. The words replace the ink in place.
   */
  pending?: boolean;
  disabled?: boolean;
  /** What a screen reader says when the label is not enough: "Revoke iPhone 17". */
  accessibilityLabel?: string;
  layout?: Layout;
};

/** A button's look from its props: the control's, at its size. */
export function buttonLook(props: r<ButtonProps>): ButtonLook {
  return { ...controlLook(props), size: props.size ?? "medium" };
}

/**
 * One button for every emphasis, tone and size, on both platforms. iOS: every
 * button is Liquid Glass, the primary `glassProminent` in the accent and the
 * rest `glass`, at the system's control sizes (§0 R-3). Android: M3
 * Expressive's filled (primary), tonal (secondary, always with a visible
 * fill) and text (tertiary) buttons at the XS, S and M token sizes. A
 * destructive button is red; a busy one shows a spinner and takes no press;
 * a disabled one takes the system's disabled style.
 */
export function Button(props: r<ButtonProps>) {
  const theme = useTheme();
  const layout = useLayout(props.layout);
  const look = buttonLook(props);
  return theme.platform === "android" ? (
    <AndroidButton look={look} layout={layout} />
  ) : (
    <IosButton look={look} layout={layout} />
  );
}
