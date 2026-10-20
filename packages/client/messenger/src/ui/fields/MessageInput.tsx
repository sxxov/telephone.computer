import { TextInput } from "react-native";
import { caretProps } from "../components/caret";
import { useLayout } from "../primitives/layout";
import type { Layout } from "../primitives/vocabulary";
import { useTheme } from "../theme/useTheme";

export type MessageInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** What an empty input says, and what a screen reader names it: "Message". */
  placeholder: string;
  /** Sends from the keyboard, where the platform offers it. */
  onSubmit?: () => void;
  disabled?: boolean;
  /** The lines it shows when empty (1) and grows to before it scrolls (6). */
  lines?: { min?: number; max?: number };
  layout?: Layout;
};

const LINES = { min: 1, max: 6 } as const;

/**
 * The growing multi-line input of the composer and Ask: the body style in the
 * primary role, at least a touch target tall (its first line in the middle),
 * growing with what is typed to `lines.max` lines and then scrolling, with the
 * caret in the accent. Its surface is its container's (the composer's glass or
 * tonal bar, the Ask sheet), so it draws none of its own.
 */
export function MessageInput(props: r<MessageInputProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  const line = body.lineHeight;
  const min = props.lines?.min ?? LINES.min;
  const max = Math.max(min, props.lines?.max ?? LINES.max);
  // One line sits in the middle of the touch target; more lines keep that padding.
  const padding = Math.max(0, (theme.size.hit - line) / 2);
  return (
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
      style={[
        {
          ...body,
          color:
            props.disabled === true
              ? theme.color.text.disabled
              : theme.color.text.primary,
          minHeight: min * line + 2 * padding,
          maxHeight: max * line + 2 * padding,
          paddingVertical: padding,
          paddingHorizontal: theme.spacing[4],
          textAlignVertical: "top",
        },
        placement,
      ]}
    />
  );
}
