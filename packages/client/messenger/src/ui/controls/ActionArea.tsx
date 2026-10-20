import { BottomAction } from "../components/BottomAction";
import type { Action, ActionTone } from "../primitives/vocabulary";

/** An action of the area: its words, its press, and whether it loses something. */
type ActionAreaAction = Action & { tone?: ActionTone };

export type ActionAreaProps = {
  /** The screen's one primary action, always drawn prominent (§0 R-4). */
  primary: ActionAreaAction;
  /** A second, quieter action: glass or tonal (`secondary`, the default), or text (`tertiary`). */
  secondary?: ActionAreaAction & { emphasis?: "secondary" | "tertiary" };
};

/**
 * The bottom of a screen: one primary and an optional secondary, floating
 * on iOS and in a bar on Android; it gives the list above it its inset.
 * Stub: today's BottomAction; UL-11 draws icons, busy and the destructive
 * tone, and owns the inset through context.
 */
export function ActionArea(props: r<ActionAreaProps>) {
  const { primary, secondary } = props;
  return (
    <BottomAction
      primary={{
        label: primary.label,
        onPress: primary.onPress,
        disabled: primary.disabled === true || primary.busy === true,
      }}
      {...(secondary === undefined
        ? {}
        : {
            secondary: {
              label: secondary.label,
              onPress: secondary.onPress,
              variant: secondary.emphasis === "tertiary" ? "text" : "glass",
            },
          })}
    />
  );
}
