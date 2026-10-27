import { PixelRatio, TextInput, View, useWindowDimensions } from "react-native";
import { caretProps } from "./caret";
import { useLayout } from "../primitives/layout";
import type { Theme } from "../theme/theme";
import type { Layout } from "../primitives/vocabulary";
import { grow } from "../theme/glyph";
import { useTheme } from "../theme/useTheme";

export type MessageInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** What an empty input says, and what a screen reader names it: "Message". */
  placeholder: string;
  /** Sends from the keyboard, where the platform offers it. */
  onSubmit?: () => void;
  disabled?: boolean;
  /**
   * A button follows the text in the same field (the composer's refine glyph): the text runs up to it, keeping
   * only a small gap, not the field's trailing inset (AD4-15). The field holds only its text (OWN-3): the composer
   * stops passing this, and this goes, when it removes its refine control (UL-65).
   */
  beforeAccessory?: boolean;
  /** The lines it shows when empty (1) and grows to before it scrolls (6). */
  lines?: { min?: number; max?: number };
  layout?: Layout;
};

const LINES = { min: 1, max: 6 } as const;

/**
 * The height of one line as the text view draws it (AD3-10): the style's line
 * height at the text size now on the device, which on Android follows the
 * system's font curve, not the scale (`grow`), and which Android rounds up to a
 * whole pixel per line. A view of a fraction of a line more or less than its
 * lines slices the first line it scrolls to.
 */
function lineAt(
  theme: r<Theme>,
  lineHeight: number,
  cap: number | undefined,
  fontScale: number,
): number {
  const drawn = grow(theme, lineHeight, cap ?? fontScale, fontScale);
  if (theme.platform !== "android") return drawn;
  const density = PixelRatio.get();
  return Math.ceil(drawn * density) / density;
}

/**
 * The growing multi-line input of the composer and Ask: the body style in the
 * primary role (it holds its text and nothing else: no icon or button inside it, OWN-3), at least a touch target tall (its first line in the middle),
 * growing with what is typed to `lines.max` lines and then scrolling, with the
 * caret in the accent. Its surface is its container's (the composer's glass or
 * tonal bar, the Ask sheet), so it draws none of its own.
 *
 * The touch target's padding is around the text view, not inside it: text
 * scrolls through the view's own insets, so with the padding inside, the line
 * before the first visible one showed half in it, sliced at the field's edge
 * (AD0-52). The view is exactly its lines tall, so every line shown is whole.
 */
export function MessageInput(props: r<MessageInputProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  // The line as it is drawn at the text size now on the device, so the view is a whole number of lines tall at every size.
  const { fontScale } = useWindowDimensions();
  const line = lineAt(theme, body.lineHeight, maxFontSizeMultiplier, fontScale);
  const min = props.lines?.min ?? LINES.min;
  const max = Math.max(min, props.lines?.max ?? LINES.max);
  // One line sits in the middle of the touch target; more lines keep that padding.
  const padding = Math.max(0, (theme.size.hit - body.lineHeight) / 2);
  return (
    <View style={[{ paddingVertical: padding }, placement]}>
      <TextInput
        multiline
        accessibilityLabel={props.placeholder}
        placeholder={props.placeholder}
        placeholderTextColor={theme.color.text.secondary}
        {...caretProps(theme)}
        value={props.value}
        onChangeText={props.onChange}
        editable={props.disabled !== true}
        {...(props.onSubmit === undefined
          ? {}
          : { onSubmitEditing: props.onSubmit, submitBehavior: "submit" })}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        // A touch on the padding above or below reaches the field, as when it was inside.
        hitSlop={{ top: padding, bottom: padding }}
        style={{
          ...body,
          color:
            props.disabled === true
              ? theme.color.text.disabled
              : theme.color.text.primary,
          minHeight: min * line,
          maxHeight: max * line,
          paddingVertical: 0,
          // The field holds its text and its placeholder only (OWN-3, T18): they run to the trailing inset, 12 on both platforms.
          paddingLeft: theme.spacing[4],
          paddingRight:
            props.beforeAccessory === true
              ? theme.spacing[1]
              : theme.spacing[3],
          textAlignVertical: "top",
        }}
      />
    </View>
  );
}
