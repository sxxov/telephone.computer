import type { ReactNode } from "react";
import { Pressable, type PressableStateCallbackType } from "react-native";
import { pressFeedback } from "../components/press";
import { useTheme } from "../theme/useTheme";
import { useLayout } from "./layout";
import type { Layout } from "./vocabulary";

export type TouchableProps = {
  onPress: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  /** Its action is running: it takes no press until it ends. */
  busy?: boolean;
  /** `row` shows the platform's row highlight; `control` dims or ripples as a control does. */
  feedback?: "row" | "control";
  /** By default a screen reader reads the content. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** `button` by default; a choice is a `radio` (one of several) or a `checkbox` (any number). */
  accessibilityRole?: "button" | "link" | "radio" | "checkbox";
  /** Whether a radio or checkbox is chosen. */
  checked?: boolean;
  layout?: Layout;
  children: ReactNode;
};

/**
 * Anything the person can press: the one owner of the pressed, disabled and
 * busy states of every kit control. UL-10 adds the disabled and busy layers:
 * today each control dims a disabled state its own way, and Touchable's one
 * disabled look replaces them.
 */
export function Touchable(props: r<TouchableProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const blocked = props.disabled === true || props.busy === true;
  const feedback = pressFeedback(theme, {}, { row: props.feedback === "row" });
  return (
    <Pressable
      style={(state: r<PressableStateCallbackType>) => [
        feedback.style(state),
        placement,
      ]}
      android_ripple={feedback.android_ripple}
      onPress={props.onPress}
      {...(props.onLongPress === undefined
        ? {}
        : { onLongPress: props.onLongPress })}
      disabled={blocked}
      accessibilityRole={props.accessibilityRole ?? "button"}
      accessibilityState={{
        disabled: props.disabled === true,
        busy: props.busy === true,
        ...(props.checked === undefined ? {} : { checked: props.checked }),
      }}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel })}
      {...(props.accessibilityHint === undefined
        ? {}
        : { accessibilityHint: props.accessibilityHint })}
    >
      {props.children}
    </Pressable>
  );
}
