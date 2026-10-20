import type { ColorValue, ImageSourcePropType } from "react-native";
import type { IconName } from "../icons";
import type { ActionTone, Emphasis } from "../primitives/vocabulary";
import { useNativeSymbol } from "../symbols";
import type { Theme } from "../theme/theme";
import type { TypeStyleName } from "../theme/typeStyles";

/** `large` is a screen's bottom action and spans its layout; `medium` a button in content; `small` one in a row. */
export type ButtonSize = "small" | "medium" | "large";

/**
 * What a control of the button family draws, resolved once from its props by
 * the facade, so the iOS and Android renderers read the same decisions.
 */
export type ControlLook = {
  label: string;
  onPress: () => void;
  emphasis: Emphasis;
  tone: ActionTone;
  icon: IconName | undefined;
  /** Its action runs: a spinner in place of the label or glyph. */
  busy: boolean;
  /** It takes no press: disabled, or busy. */
  blocked: boolean;
  /** Drawn in the system's disabled style. A busy control is not: it keeps its colours, and ignores a press. */
  disabled: boolean;
  /** What a screen reader says. */
  accessibilityLabel: string;
};

/** A button's look: the control's, and its size. */
export type ButtonLook = ControlLook & { size: ButtonSize };

type LookProps = {
  label: string;
  onPress: () => void;
  emphasis?: Emphasis | undefined;
  tone?: ActionTone | undefined;
  icon?: IconName | undefined;
  busy?: boolean | undefined;
  disabled?: boolean | undefined;
  accessibilityLabel?: string | undefined;
};

const IGNORE = () => undefined;

/** A control's look from its props: `secondary` and `default` unless it says otherwise. */
export function controlLook(props: r<LookProps>): ControlLook {
  const busy = props.busy === true;
  const disabled = props.disabled === true;
  return {
    label: props.label,
    // A busy control keeps its look, with its spinner, and its press does nothing.
    onPress: busy ? IGNORE : props.onPress,
    emphasis: props.emphasis ?? "secondary",
    tone: props.tone ?? "default",
    icon: props.icon,
    busy,
    blocked: busy || disabled,
    disabled,
    accessibilityLabel: props.accessibilityLabel ?? props.label,
  };
}

/**
 * The type style of a button's label. iOS: the small button style in a row,
 * the button style elsewhere. Android: M3 Expressive's medium (56 dp) button
 * takes titleMedium (`button`), the smaller ones labelLarge (`smallButton`).
 */
export function labelStyleOf(
  size: ButtonSize,
  platform: Theme["platform"],
): TypeStyleName {
  if (platform === "android")
    return size === "large" ? "button" : "smallButton";
  return size === "small" ? "smallButton" : "button";
}

/**
 * The fill of a prominent (primary) control: the accent (C135), or the
 * destructive colour when the action loses something.
 */
export function prominentFill(theme: r<Theme>, tone: ActionTone): ColorValue {
  return tone === "destructive"
    ? theme.color.status.destructive
    : theme.color.accent.fill;
}

/**
 * iOS: the colour of a control's label and glyph. The system's disabled
 * style dims the glass, and the label takes the disabled colour with it; a
 * prominent control's label is the accent's own (the system's white would
 * not read on the light accent of dark mode).
 */
export function iosInk(theme: r<Theme>, look: r<ControlLook>): ColorValue {
  const { text, status } = theme.color;
  if (look.disabled) return text.disabled;
  if (look.emphasis === "primary") return text.onAccent;
  return look.tone === "destructive" ? status.destructive : text.primary;
}

/** Colours a Material control takes; one left out keeps the variant's own (from the monochrome scheme). */
export type MaterialColors = {
  containerColor?: ColorValue;
  contentColor?: ColorValue;
};

/**
 * Android: the colours of a filled, tonal or text control. Filled takes the
 * accent; tonal keeps Material's own secondary container from the host's
 * monochrome scheme, so it always has a visible fill (R3-02); text takes the
 * accent's ink. A destructive control is drawn in the error colour. Disabled
 * colours are always Material's own.
 */
export function materialColors(
  theme: r<Theme>,
  look: r<ControlLook>,
): MaterialColors {
  const destructive = look.tone === "destructive";
  if (look.emphasis === "primary")
    return {
      containerColor: prominentFill(theme, look.tone),
      contentColor: theme.color.text.onAccent,
    };
  if (destructive) return { contentColor: theme.color.status.destructive };
  return look.emphasis === "tertiary"
    ? { contentColor: theme.color.accent.fill }
    : {};
}

/** The file a Material Symbol was drawn to, as the Material module's views take an icon ("" until drawn). */
export function symbolFile(
  source: r<ImageSourcePropType> | null | undefined,
): string {
  if (source === null || source === undefined) return "";
  if (typeof source !== "object" || !("uri" in source)) return "";
  return typeof source.uri === "string" ? source.uri : "";
}

/**
 * A glyph for the Material module's views on Android: the file its symbol
 * was drawn to (the view tints it, so it is drawn once, at the bar size),
 * or "" until it is drawn and for none. iOS reads `ICONS` directly.
 */
export function useModuleIcon(name: IconName | undefined): string {
  const drawn = useNativeSymbol(name ?? "add", 24, "foreground");
  return name === undefined ? "" : symbolFile(drawn.android);
}
