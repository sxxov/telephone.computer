import {
  Button,
  GlassEffectContainer,
  HStack,
  Image,
  RNHostView,
} from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useState, type ReactNode } from "react";
import {
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { ICON_SIZE } from "../../../ui/components/Icon";
import { NativeHost } from "../../../ui/components/NativeHost";
import { ICONS } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ComposerModel } from "../hooks/useComposer";
import { MessageInput } from "./MessageInput";

/** The gap between the three pieces, which is also how near glass has to come to blend with its neighbour. */
const GAP = 8;

/**
 * The glyph's box inside a round glass button: the system pads it by about 7
 * pt on each side, so the circle is the 44 pt touch target, as tall as the
 * field beside it (DR-09: Send was a 59 pt circle beside a 44 pt field).
 */
export const ROUND_GLYPH_BOX = 30;

/** Attach, the wand and Send, each a touch target wide, beside the field's text. */
const BESIDE_FIELD = 3;

/** The field's text area: the row less the round buttons, the wand and the gaps. */
function fieldWidth(row: number, hit: number): number {
  return Math.max(hit, row - BESIDE_FIELD * hit - 2 * GAP);
}

export type ComposerRowIosProps = {
  model: ComposerModel;
  /** The Attach button with its menu: a SwiftUI view for this row's host. */
  attach: ReactNode;
  /** Opens the refine panel; null when there is nothing to refine for. */
  onRefine: (() => void) | null;
};

/**
 * iOS: the composer's row is one Liquid Glass group in one SwiftUI host, so
 * its pieces are native glass that reacts to touch and blends with its
 * neighbours: the Attach button (a glass circle with the system menu), the
 * field with the refine wand inside it (the text input is React Native's,
 * hosted in the glass capsule), and Send as the prominent glass button. The
 * host takes its height from the field, which grows with what is typed.
 */
export function ComposerRowIos(props: r<ComposerRowIosProps>) {
  const theme = useTheme();
  const { tokens, size } = theme;
  const { model } = props;
  const refine = props.onRefine !== null && model.sends;
  const window = useWindowDimensions();
  // The row's width, read from its own layout; until then, the window less the composer's margins.
  const [row, setRow] = useState(window.width - 2 * theme.space.md);
  return (
    <View
      onLayout={(event: r<LayoutChangeEvent>) =>
        setRow(event.nativeEvent.layout.width)
      }
    >
      <NativeHost
        layout={{ alignSelf: "stretch" }}
        matchContents={{ vertical: true }}
      >
        <GlassEffectContainer spacing={GAP}>
          <HStack alignment="bottom" spacing={GAP}>
            {props.attach}
            <HStack
              alignment="bottom"
              spacing={0}
              modifiers={[
                frame({ minHeight: size.hit }),
                glassEffect({
                  glass: { variant: "regular" },
                  shape: "roundedRectangle",
                  cornerRadius: size.hit / 2,
                }),
              ]}
            >
              <RNHostView matchContents={{ vertical: true }}>
                <MessageInput model={model} width={fieldWidth(row, size.hit)} />
              </RNHostView>
              <Button
                onPress={props.onRefine ?? noop}
                modifiers={[
                  buttonStyle("borderless"),
                  disabledModifier(!refine),
                  accessibilityLabel("Refine with a prompt"),
                ]}
              >
                <Image
                  systemName={ICONS.wand.ios}
                  modifiers={[
                    font({ size: ICON_SIZE, weight: "semibold" }),
                    foregroundStyle(refine ? tokens.primary : tokens.subtle),
                    frame({ minWidth: size.hit, minHeight: size.hit }),
                  ]}
                />
              </Button>
            </HStack>
            <Button
              onPress={model.send}
              modifiers={[
                buttonStyle("glassProminent"),
                buttonBorderShape("circle"),
                controlSize("regular"),
                tint(tokens.primary),
                disabledModifier(!model.canSend),
                accessibilityLabel("Send"),
                accessibilityIdentifier("composer-send"),
              ]}
            >
              <Image
                systemName={ICONS.send.ios}
                modifiers={[
                  font({ size: ICON_SIZE, weight: "bold" }),
                  foregroundStyle(tokens.primaryForeground),
                  frame({ width: ROUND_GLYPH_BOX, height: ROUND_GLYPH_BOX }),
                ]}
              />
            </Button>
          </HStack>
        </GlassEffectContainer>
      </NativeHost>
    </View>
  );
}

function noop(): void {
  // The wand is disabled when there is nothing to refine for.
}
