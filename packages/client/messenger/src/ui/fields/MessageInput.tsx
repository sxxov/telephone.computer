import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Text as NativeText,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type TextInputProps,
  type TextLayoutEvent,
} from "react-native";
import { caretProps } from "./caret";
import {
  LINES,
  fieldPadding,
  lineAt,
  useLines,
  type DraftLines,
} from "./messageLines";
import { Text } from "../primitives/Text";
import { useLayout } from "../primitives/layout";
import type { Theme } from "../theme/theme";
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
  /**
   * A button follows the text in the same field (the composer's refine glyph): the text runs up to it, keeping
   * only a small gap, not the field's trailing inset (AD4-15). The field holds only its text (OWN-3): the composer
   * stops passing this, and this goes, when it removes its refine control (UL-65).
   */
  beforeAccessory?: boolean;
  /** The lines it shows when empty (1) and grows to before it scrolls (6). */
  lines?: { min?: number; max?: number };
  layout?: Layout;
  /**
   * The lines the field needs now, told whenever they change (and once at mount). With this the field is drawn `max` lines tall at
   * all times and its parent clips it to the height it shows, which the parent animates on the UI thread: a new line is a line the
   * text view already has room for, never one it scrolls to and the field then grows to (the iOS composer, C150).
   */
  onLines?: (lines: number) => void;
  /** How many times the field was asked to take the keyboard: each new count focuses it. */
  focusAsks?: number;
  /** The lines a multi-line text was read to be, at this window's width and text size, told once they are read (kept with the draft). */
  onRead?: (read: DraftLines) => void;
};

/**
 * A field that takes nothing says why on one line, truncated, at the height of one line of the field (OWN-6): the
 * placeholder of a text view would wrap and make the row taller.
 */
function DisabledLine(
  props: r<{
    placeholder: string;
    height: number;
    padding: number;
    placement: r<ReturnType<typeof useLayout>>;
  }>,
) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={props.placeholder}
      style={[
        {
          paddingVertical: props.padding,
          minHeight: props.height,
          justifyContent: "center",
        },
        props.placement,
      ]}
    >
      <View
        style={{
          paddingLeft: theme.spacing[4],
          paddingRight: theme.spacing[3],
        }}
      >
        <Text textStyle="body" tone="tertiary" lines={1}>
          {props.placeholder}
        </Text>
      </View>
    </View>
  );
}

/**
 * The same words, in the same type, at the width the field's own text has, drawn hidden: what they come to is the
 * lines the field needs. It is read on mount and on every value, so a draft or a suggestion set before the field
 * was laid out grows it at once, which `onContentSizeChange` alone does not say (OWN-2).
 */
function LinesProbe(
  props: r<{ value: string; width: number; onLines: (lines: number) => void }>,
) {
  const theme = useTheme();
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  return (
    <NativeText
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      onTextLayout={(event: r<TextLayoutEvent>) =>
        props.onLines(event.nativeEvent.lines.length)
      }
      style={{
        ...body,
        position: "absolute",
        opacity: 0,
        left: 0,
        width: props.width,
      }}
    >
      {props.value}
    </NativeText>
  );
}

/** The text view's ref, which takes the keyboard each time the count of asks goes up (a swipe to reply puts the person in the field). */
function useFocusWhenAsked(asks: number) {
  const input = useRef<TextInput>(null);
  useEffect(() => {
    if (asks > 0) input.current?.focus();
  }, [asks]);
  return input;
}

/** What the text view's style needs of the field around it. */
type InputStyleSpec = {
  lines: number;
  line: number;
  min: number;
  max: number;
  hidden: boolean;
  disabled: boolean;
  beforeAccessory: boolean;
  /** The view is `max` lines tall at all times and its parent clips it (`MessageInputProps.onLines`). */
  whole: boolean;
};

/**
 * The text view's style: the body type in the primary role, its height, and the insets its text runs through.
 *
 * Android: the view is at least the lines read so far and as tall as its own text needs, up to `max`. A count read a line
 * short (the hidden copy breaks its lines with another strategy than the text view, and the view's own report can lag a
 * keystroke) left the view a line short of its text, scrolled to the caret with the first lines out of sight (UL-71 S2).
 * iOS keeps the exact height of the lines read, or with `whole` all `max` lines: the parent shows only the lines read, so the
 * text view never scrolls to a line the parent has not made room for yet.
 */
function inputStyle(theme: r<Theme>, spec: r<InputStyleSpec>) {
  const { maxFontSizeMultiplier: _scaled, ...body } = theme.textStyle.body.rn;
  const { line } = spec;
  return {
    ...body,
    color: spec.disabled ? theme.color.text.disabled : theme.color.text.primary,
    ...(theme.platform === "android"
      ? { minHeight: spec.lines * line }
      : {
          minHeight: spec.min * line,
          height: (spec.whole ? spec.max : spec.lines) * line,
        }),
    maxHeight: spec.max * line,
    opacity: spec.hidden ? 0 : 1,
    paddingVertical: 0,
    // The field holds its text and its placeholder only (OWN-3, T18): they run to the trailing inset, 12 on both platforms.
    paddingLeft: theme.spacing[4],
    paddingRight: spec.beforeAccessory ? theme.spacing[1] : theme.spacing[3],
    textAlignVertical: "top",
  } as const;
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
  const [room, setRoom] = useState(0);
  const placement = useLayout(props.layout);
  const { maxFontSizeMultiplier, ...body } = theme.textStyle.body.rn;
  // The line as it is drawn at the text size now on the device, so the view is a whole number of lines tall at every size.
  const { fontScale } = useWindowDimensions();
  const line = lineAt(theme, body.lineHeight, maxFontSizeMultiplier, fontScale);
  const min = props.lines?.min ?? LINES.min;
  const max = Math.max(min, props.lines?.max ?? LINES.max);
  // One line sits in the middle of the touch target; more lines keep that padding.
  const padding = fieldPadding(theme);
  // The last words the field sent up itself: what it holds, not words that arrive from outside it.
  const own = useRef<string | null>(null);
  const { lines, reading, hidden } = useLines(
    props.value,
    { min, max },
    own,
    props.onRead,
  );
  const { onLines } = props;
  const input = useFocusWhenAsked(props.focusAsks ?? 0);
  useLayoutEffect(() => onLines?.(lines), [lines, onLines]);
  const across = Math.max(0, room - theme.spacing[4] - theme.spacing[3]);
  if (props.disabled === true && props.value === "")
    return (
      <DisabledLine
        placeholder={props.placeholder}
        height={min * line + 2 * padding}
        padding={padding}
        placement={placement}
      />
    );
  return (
    <View
      style={[{ paddingVertical: padding }, placement]}
      onLayout={(event: r<LayoutChangeEvent>) =>
        setRoom(event.nativeEvent.layout.width)
      }
    >
      {across > 0 && props.value !== "" && (
        <LinesProbe
          value={props.value}
          width={across}
          onLines={(probed: number) => reading({ probed })}
        />
      )}
      <TextInput
        ref={input}
        multiline
        accessibilityLabel={props.placeholder}
        placeholder={props.placeholder}
        placeholderTextColor={theme.color.text.secondary}
        onContentSizeChange={(
          event: r<
            Parameters<NonNullable<TextInputProps["onContentSizeChange"]>>[0]
          >,
        ) =>
          reading({
            typed: Math.round(event.nativeEvent.contentSize.height / line),
          })
        }
        {...caretProps(theme)}
        value={props.value}
        onChangeText={(text: string) => {
          own.current = text;
          props.onChange(text);
        }}
        editable={props.disabled !== true}
        {...(props.onSubmit === undefined
          ? {}
          : { onSubmitEditing: props.onSubmit, submitBehavior: "submit" })}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        // A touch on the padding above or below reaches the field, as when it was inside.
        hitSlop={{ top: padding, bottom: padding }}
        style={inputStyle(theme, {
          lines,
          line,
          min,
          max,
          hidden,
          disabled: props.disabled === true,
          beforeAccessory: props.beforeAccessory === true,
          whole: onLines !== undefined,
        })}
      />
    </View>
  );
}
