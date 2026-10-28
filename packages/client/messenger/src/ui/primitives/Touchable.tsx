import type { ReactNode } from "react";
import {
  Pressable,
  type ColorValue,
  type PressableStateCallbackType,
} from "react-native";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { useLayout } from "./layout";
import { ControlStateContext } from "./tone";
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

const DISABLED = { disabled: true };
const ENABLED = { disabled: false };

/**
 * The state layer over a control, from `color.state` (DC-30). Pressed: on
 * iOS a row shows the highlight behind it and any other control dims, as the
 * system's do; on Android the ripple draws it. Busy dims the control on both
 * platforms and holds nothing behind it: a ripple cannot be held, and a
 * pressed band held for the length of a wait read as a slab (K-6), so the
 * control reads as taken, not as disabled.
 */
function stateLayer(
  theme: r<Theme>,
  row: boolean,
  state: r<{ busy: boolean; pressed: boolean }>,
): r<{ backgroundColor: ColorValue }> | { opacity: number } | false {
  if (state.busy) return { opacity: theme.state.pressedOpacity };
  if (!state.pressed) return false;
  return row
    ? { backgroundColor: theme.color.state.pressed }
    : { opacity: theme.state.pressedOpacity };
}

/**
 * Anything the person can press: the one owner of the pressed, busy and
 * disabled states of every control the kit draws in React Native. A disabled
 * one takes no press, and its content draws the one disabled look: text and
 * glyphs in the disabled label colour, raised and inset fills in the
 * disabled fill (`Text`, `Icon`, `Surface` read it), never a dimmed copy of
 * the enabled control. Native controls take the same colours
 * (the theme's `state` and `text.disabled` roles).
 */
export function Touchable(props: r<TouchableProps>) {
  const theme = useTheme();
  const placement = useLayout(props.layout);
  const disabled = props.disabled === true;
  const busy = props.busy === true;
  const row = props.feedback === "row";
  const ios = theme.platform === "ios";
  return (
    <ControlStateContext value={disabled ? DISABLED : ENABLED}>
      <Pressable
        style={(state: r<PressableStateCallbackType>) => [
          stateLayer(theme, row, { busy, pressed: ios && state.pressed }),
          placement,
        ]}
        android_ripple={ios ? undefined : { color: theme.color.state.pressed }}
        onPress={props.onPress}
        {...(props.onLongPress === undefined
          ? {}
          : { onLongPress: props.onLongPress })}
        disabled={disabled || busy}
        accessibilityRole={props.accessibilityRole ?? "button"}
        accessibilityState={{
          disabled,
          busy,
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
    </ControlStateContext>
  );
}
