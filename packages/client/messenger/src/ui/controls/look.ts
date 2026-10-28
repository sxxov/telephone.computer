import { useContext } from "react";
import type { ColorValue, ImageSourcePropType } from "react-native";
import type { IconName } from "../icons";
import type { IconRole } from "../primitives/iconSize";
import {
  resolveSurface,
  SurfaceContext,
  useSurface,
} from "../primitives/surfaceContext";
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
  /** It takes no press: disabled, busy, or pending. */
  blocked: boolean;
  /** Its state is still being read (C146): drawn as it will be, its words a shimmering ink slot, taking no press. */
  pending: boolean;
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
  pending?: boolean | undefined;
  accessibilityLabel?: string | undefined;
};

const IGNORE = () => undefined;

/** A control's look from its props: `secondary` and `default` unless it says otherwise. */
export function controlLook(props: r<LookProps>): ControlLook {
  const busy = props.busy === true;
  const disabled = props.disabled === true;
  const pending = props.pending === true;
  return {
    label: props.label,
    // A busy or pending control keeps its look, and its press does nothing.
    onPress: busy || pending ? IGNORE : props.onPress,
    emphasis: props.emphasis ?? "secondary",
    tone: props.tone ?? "default",
    icon: props.icon,
    busy,
    blocked: busy || disabled || pending,
    pending,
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

/** How wide a letter of a button's label runs, as a share of its font size: semibold system text, with room to spare. */
const LETTER_EM = 0.6;

/**
 * Whether a button's label needs more than `room` points on one line at the text size now on the device, so
 * its words wrap (iOS draws text only inside a width it is given). An estimate from the letters, made before
 * the label is drawn; a label near the edge is the only one it can misjudge.
 */
export function labelWraps(
  label: string,
  style: r<{ fontSize: number; maxFontSizeMultiplier: number }>,
  fontScale: number,
  room: number,
): boolean {
  const size =
    style.fontSize * Math.min(fontScale, style.maxFontSizeMultiplier);
  return label.length * size * LETTER_EM > room;
}

/**
 * The size role of a labelled button's glyph (C142): 1em of the label, so the
 * role named for the label's type style. A chip's glyph is `smallButton` too.
 */
export function glyphRoleOf(
  size: ButtonSize,
  platform: Theme["platform"],
): "button" | "smallButton" {
  return labelStyleOf(size, platform) === "button" ? "button" : "smallButton";
}

/**
 * The fill of a prominent (primary) control: the accent (C135), or the
 * destructive fill when the action loses something (on iOS the system red its
 * menus and alerts draw, AD0-4).
 */
export function prominentFill(theme: r<Theme>, tone: ActionTone): ColorValue {
  return tone === "destructive"
    ? theme.color.status.destructiveFill
    : theme.color.accent.fill;
}

/**
 * iOS: the colour of a control's label and glyph. A disabled control's label
 * takes the disabled colour on the disabled fill (AD0-10); a prominent
 * control's label is the accent's own (the system's white would not read on
 * the light accent of dark mode), and the same ink on the destructive red
 * (AD3-4: one red for the fill and for destructive words).
 */
export function iosInk(theme: r<Theme>, look: r<ControlLook>): ColorValue {
  const { text, status } = theme.color;
  if (look.disabled) return text.disabled;
  if (look.emphasis === "primary")
    return look.tone === "destructive" ? text.onDestructive : text.onAccent;
  return look.tone === "destructive" ? status.destructive : text.primary;
}

/** Colours a Material control takes; one left out keeps the variant's own (from the monochrome scheme). */
export type MaterialColors = {
  containerColor?: ColorValue;
  contentColor?: ColorValue;
  disabledContainerColor?: ColorValue;
  disabledContentColor?: ColorValue;
};

/**
 * Android: the colours of a filled, tonal or text control. Filled takes the
 * accent; tonal takes `quiet`, the inset fill of the surface it sits on, so a
 * tonal control and a field are the same grey and it always has a visible
 * fill (R3-02, AD0-2); text takes the accent's ink. A destructive control is
 * drawn in the error colour. A disabled control takes `disabledColors`.
 */
export function materialColors(
  theme: r<Theme>,
  look: r<ControlLook>,
  quiet: r<ColorValue>,
): MaterialColors {
  const destructive = look.tone === "destructive";
  if (look.emphasis === "primary")
    return {
      containerColor: prominentFill(theme, look.tone),
      contentColor: destructive
        ? theme.color.text.onDestructive
        : theme.color.text.onAccent,
    };
  const ink = destructive
    ? theme.color.status.destructive
    : look.emphasis === "tertiary"
      ? theme.color.accent.fill
      : theme.color.text.primary;
  return look.emphasis === "tertiary"
    ? { contentColor: ink }
    : { containerColor: quiet, contentColor: ink };
}

/**
 * The one disabled look of a Material control, drawn by the control itself
 * (AD0-112): the opaque disabled fill and the disabled label or glyph, the
 * same for every emphasis. A control that has no container passes
 * `containerless` and gets the label's colour alone.
 */
export function disabledColors(
  theme: r<Theme>,
  containerless = false,
): Pick<MaterialColors, "disabledContainerColor" | "disabledContentColor"> {
  const content = { disabledContentColor: theme.color.text.disabled };
  return containerless
    ? content
    : { ...content, disabledContainerColor: theme.color.state.disabledFill };
}

/**
 * The inset fill of the surface a control sits on: a tonal control's container,
 * a quiet pill's fill. On a surface that is itself the inset grey (a callout or
 * a chip group on the plain page, where nothing is lighter than the page, so a
 * raised surface takes the inset tone) that fill would be the container's own
 * and the capsule would vanish, leaving a button as loose bold text (AD2-1): the
 * control takes `surface.onInset` there, white in light, on both platforms.
 */
export function useQuietFill(theme: r<Theme>): ColorValue {
  const container = useContext(SurfaceContext);
  if (container.level === "inset") return theme.color.surface.onInset;
  return resolveSurface(theme, container, "inset", undefined).fill;
}

/**
 * The fill of a button's capsule that is not the accent's (T14): the surface's inset fill, except for a destructive
 * button, whose fill is the red wash (the destructive red at about 12 %, 18 % in dark, over the row). The inset grey is
 * darker than a white row in light and lighter than a dark row in dark, so a button drawn on it read as sunk in one
 * look and raised in the other (Revoke, Clear: UL-66-ctxedge-backlabel-2); a tint of the button's own colour is no
 * step of the grey ladder, so it never changes direction.
 */
export function buttonQuietFill(
  theme: r<Theme>,
  look: r<ControlLook>,
  quiet: r<ColorValue>,
): ColorValue {
  return look.emphasis !== "primary" && look.tone === "destructive"
    ? theme.color.status.destructiveWash
    : quiet;
}

/**
 * The raised fill of the surface a tappable control sits on, for a control the owner reads as one more row of its group
 * (the profile's action tiles, T14): lighter than its page in light and in dark (white over the grouped page, the
 * dark raised step over black), the same tone as the grouped rows beside it, never the inset grey, whose direction flips between the looks
 * and is for fields and quiet fills. On the iOS plain page, where nothing is lighter than the page, it is the inset
 * grey, as every raised surface there is (`resolveSurface`).
 */
export function useRaisedFill(theme: r<Theme>): ColorValue {
  const container = useContext(SurfaceContext);
  return resolveSurface(theme, container, "raised", undefined).fill;
}

/**
 * The one disabled look of every control (AD0-10, AD0-112): the disabled
 * fill, drawn over the colour of the surface the control sits on, so it is
 * opaque and content never shows through it (AD0-104). Lowest first.
 */
export function useDisabledFills(theme: r<Theme>): readonly ColorValue[] {
  return [useSurface(theme).fill, theme.color.state.disabledFill];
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
 * The glyphs the Material module draws itself, filled, because the symbol font draws outlines
 * only (AD0-31): the module reads the name in place of a file.
 */
const BUILT_IN: Partial<Record<IconName, string>> = { send: "builtin:send" };

/**
 * A glyph for the Material module's views on Android: the file its symbol
 * was drawn to at the size role of the control it sits in (the view tints it
 * and sets its own size, so the role is what the file is drawn at: sharp at
 * that size), or "" until it is drawn and for none. iOS reads `ICONS` directly.
 */
export function useModuleIcon(
  name: IconName | undefined,
  role: IconRole,
): string {
  const drawn = useNativeSymbol(name ?? "add", role, "primary");
  if (name === undefined) return "";
  return BUILT_IN[name] ?? symbolFile(drawn.android);
}
