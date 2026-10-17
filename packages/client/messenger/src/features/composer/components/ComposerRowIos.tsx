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
import type { ReactNode } from "react";
import { ICON_SIZE } from "../../../ui/components/Icon";
import { NativeHost } from "../../../ui/components/NativeHost";
import { ICONS } from "../../../ui/icons";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ComposerModel } from "../hooks/useComposer";
import { MessageInput } from "./MessageInput";

/** The gap between the three pieces, which is also how near glass has to come to blend with its neighbour. */
const GAP = 8;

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
  return (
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
              <MessageInput model={model} />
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
                frame({ minWidth: size.hit, minHeight: size.hit }),
              ]}
            />
          </Button>
        </HStack>
      </GlassEffectContainer>
    </NativeHost>
  );
}

function noop(): void {
  // The wand is disabled when there is nothing to refine for.
}
