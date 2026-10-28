import {
  Button as SwiftButton,
  GlassEffectContainer,
  HStack,
  Host,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions } from "react-native";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";

/**
 * The iOS notice (T17), in or out of the page's flow: one regular-glass capsule
 * that hugs its words, at most the width between the page's margins, 44 pt tall.
 * The words are the body in the label colour; the action, when there is one, is a
 * semibold label at the end, never an accent fill. The system draws the glass, over
 * the page's soft bottom edge, so no crisp text reads through it. The caller
 * places it (`SnackbarCapsule` over the bottom edge, `InlineSnackbar` in the
 * dock) and moves it.
 */
export function GlassNotice(
  props: r<{
    text: string;
    /** The one label at the end, and what a screen reader says for it when that is not the label. */
    action?: r<{ label: string; accessibilityLabel?: string }>;
    onAction: () => void;
  }>,
) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const { action } = props;
  return (
    <Host colorScheme={theme.scheme} matchContents pointerEvents="box-none">
      <GlassEffectContainer spacing={theme.layout.item}>
        <HStack
          spacing={theme.spacing[4]}
          modifiers={[
            padding({ horizontal: theme.spacing[4] }),
            frame({
              minHeight: theme.size.hit,
              maxWidth: window.width - 2 * theme.spacing[4],
            }),
            glassEffect({ glass: { variant: "regular" }, shape: "capsule" }),
          ]}
        >
          <SwiftText
            modifiers={[
              font(nativeFont("body", "ios")),
              foregroundStyle(theme.color.text.primary),
            ]}
          >
            {props.text}
          </SwiftText>
          {action === undefined ? null : (
            <SwiftButton
              onPress={props.onAction}
              modifiers={[
                buttonStyle("plain"),
                accessibilityLabel(action.accessibilityLabel ?? action.label),
              ]}
            >
              <SwiftText
                modifiers={[
                  font(nativeFont("button", "ios", { strong: true })),
                  foregroundStyle(theme.color.text.primary),
                ]}
              >
                {action.label}
              </SwiftText>
            </SwiftButton>
          )}
        </HStack>
      </GlassEffectContainer>
    </Host>
  );
}
