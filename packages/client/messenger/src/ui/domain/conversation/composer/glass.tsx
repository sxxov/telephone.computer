import { Button as SwiftButton, Image } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  Animation,
  animation,
  buttonStyle,
  disabled as disabledModifier,
  foregroundStyle,
  frame,
  glassEffect,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { ICONS } from "../../../icons";
import { useGlyphBox } from "../../../primitives/iconSize";
import { standaloneFont } from "../../../symbols";
import type { Theme } from "../../../theme/theme";
import { useTheme } from "../../../theme/useTheme";
import { NOTHING } from "./attach";

/**
 * The composer's glass on iOS 27 (OWN-2, T16): the system's regular glass in
 * one of two shapes, the circle of (+) and Send or the field's rounded
 * rectangle, which keeps its 22 pt corners as the field grows. Nothing is
 * drawn by the app: no rim, no shadow, no fill. What is tapped is interactive
 * (the glass answers the touch); Send takes the accent as a tint while it can send.
 */
export function composerGlass(
  theme: r<Theme>,
  shape: "circle" | "field",
  options: r<{ interactive?: boolean; tint?: ColorValue }> = {},
): ModifierConfig {
  return glassEffect({
    glass: {
      variant: "regular",
      ...(options.interactive === true ? { interactive: true } : {}),
      ...(options.tint === undefined ? {} : { tint: options.tint }),
    },
    shape: shape === "circle" ? "circle" : "roundedRectangle",
    ...(shape === "field" ? { cornerRadius: theme.radius.messageField } : {}),
  });
}

/**
 * Send: a glass circle in the composer's container. Off, it is plain glass
 * with the arrow in the tertiary label, so it always reads as a shape in both
 * looks; on, it is glass tinted with the accent and the arrow in the accent's
 * ink. The change between them is the system's tint transition.
 */
export function GlassSend(
  props: r<{ label: string; enabled: boolean; onPress: () => void }>,
) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  const side = theme.size.control.iconButton;
  const { enabled } = props;
  return (
    <SwiftButton
      onPress={props.onPress}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(!enabled),
        accessibilityLabel(props.label),
      ]}
    >
      <Image
        systemName={ICONS.send.ios}
        modifiers={[
          standaloneFont(glyph),
          foregroundStyle(
            enabled ? theme.color.text.onAccent : theme.color.text.tertiary,
          ),
          frame({ width: side, height: side }),
          composerGlass(theme, "circle", {
            interactive: enabled,
            ...(enabled ? { tint: theme.color.accent.fill } : {}),
          }),
          // The tint comes and goes on the system's spring, never in one frame (OWN-2).
          animation(Animation.smooth({ duration: 0.3 }), enabled),
        ]}
      />
    </SwiftButton>
  );
}

/**
 * Attach while the chat takes nothing from here: the same glass circle, switched off, its plus in the tertiary label.
 * While the chat's capability is not known yet (`idle`) it is the enabled look, the plus in the primary label, with
 * nothing behind it: its place and look are final at first paint (OWN-6).
 */
export function GlassAttachOff(props: r<{ label: string; idle?: boolean }>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  const side = theme.size.control.iconButton;
  const plus = (
    <Image
      systemName={ICONS.add.ios}
      modifiers={[
        standaloneFont(glyph),
        foregroundStyle(
          props.idle === true
            ? theme.color.text.primary
            : theme.color.text.tertiary,
        ),
        frame({ width: side, height: side }),
        composerGlass(theme, "circle"),
        ...(props.idle === true ? [accessibilityLabel(props.label)] : []),
      ]}
    />
  );
  if (props.idle === true) return plus;
  return (
    <SwiftButton
      onPress={NOTHING}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(true),
        accessibilityLabel(props.label),
      ]}
    >
      {plus}
    </SwiftButton>
  );
}
