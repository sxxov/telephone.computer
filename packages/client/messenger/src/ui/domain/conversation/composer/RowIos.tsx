import {
  GlassEffectContainer,
  HStack,
  Host,
  Namespace,
  RNHostView,
  VStack,
} from "@expo/ui/swift-ui";
import {
  Animation,
  animation,
  frame,
  glassEffectId,
} from "@expo/ui/swift-ui/modifiers";
import { useState, type ReactNode } from "react";
import {
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { MessageInput } from "../../../fields/MessageInput";
import { SwiftMenuPart } from "../../../overlays/native/MenuIos";
import { menuSpec } from "../../../overlays/native/menuItems";
import { MOTION_ROLES, physics } from "../../../theme/motion";
import { useTheme } from "../../../theme/useTheme";
import { attachForm } from "./attach";
import { composerGlass, GlassAttachOff, GlassSend } from "./glass";
import type { ComposerRowProps } from "./types";

/** The strip's shape is placed in the row's host (`StripSlot`), and the host's glass morphs it out of the field and back, on the spatial default spring. */
const MORPH = Animation.interpolatingSpring(
  physics(MOTION_ROLES.spatial.default),
);

/** The row's host: as tall as its field, across the row, and out of the keyboard's way. */
const ROW_HOST = {
  matchContents: { vertical: true },
  ignoreSafeArea: "keyboard",
  style: { alignSelf: "stretch" },
} as const;

/** The Attach part: the system menu on a glass circle, or the same circle switched off. */
function Attach(props: r<ComposerRowProps>) {
  const theme = useTheme();
  const form = attachForm(props);
  const { attach } = props;
  if (form === "none" || attach === undefined) return null;
  return form === "menu" ? (
    <SwiftMenuPart
      spec={menuSpec({
        trigger: {
          kind: "icon",
          icon: "add",
          accessibilityLabel: attach.label,
        },
        items: attach.items,
        onSelect: attach.onSelect,
      })}
      circle={[composerGlass(theme, "circle", { interactive: true })]}
    />
  ) : (
    <GlassAttachOff label={attach.label} idle={form === "pending"} />
  );
}

/**
 * The room the field's text has: the row less the round buttons beside it
 * (Attach and Send) and the gaps between the pieces. A React Native view in a
 * SwiftUI host is laid out at the width it is given, so a field that only
 * flexes stays as wide as its placeholder and wraps every word (DR-09).
 */
function textWidth(
  row: number,
  roles: r<{ hit: number; gap: number; attach: boolean }>,
): number {
  const buttons = 1 + (roles.attach ? 1 : 0);
  const gaps = roles.attach ? 2 : 1;
  return Math.max(roles.hit, row - buttons * roles.hit - gaps * roles.gap);
}

/**
 * iOS (OWN-2, T16): the row is Liquid Glass, the system's, in one container in
 * one SwiftUI host: (+), the field and Send, each its own glass shape 8 pt
 * from the next, so they merge and morph as the field grows or the keyboard
 * rises. The field's text input is React Native's, hosted in the glass; the field
 * holds its text only (C145: no refine glyph). The host takes its height from
 * the field. It ignores the keyboard's safe area: the dock rides on the
 * keyboard by its own transform (the floating layer), and SwiftUI keeping
 * clear of the keyboard as well lifted the row a second time, 22 pt above its
 * gap (AD4-11's keyboard case). The system's soft scroll edge under the dock
 * (`ComposerDock`) keeps crisp words from lensing through the glass.
 */
export function ComposerRowIos(
  props: r<
    ComposerRowProps & {
      /** The reply's strip, a SwiftUI shape placed by `StripSlot`; null when there is none. */
      strip: r<ReactNode> | null;
      /** The host's namespace, which names its glass shapes. */
      namespace: string;
      /** The row's width, read from its layout, for the strip to lay itself out in. */
      onWidth: (width: number) => void;
    }
  >,
) {
  const theme = useTheme();
  const hit = theme.size.hit;
  const gap = theme.layout.item;
  const disabled = props.disabled === true;
  const window = useWindowDimensions();
  // The row's width, read from its own layout; until then, the window less the margins it floats in.
  const [row, setRow] = useState(window.width - 2 * theme.spacing[4]);
  const width = textWidth(row, {
    hit,
    gap,
    attach: attachForm(props) !== "none",
  });
  return (
    <View
      onLayout={(event: r<LayoutChangeEvent>) => {
        setRow(event.nativeEvent.layout.width);
        props.onWidth(event.nativeEvent.layout.width);
      }}
    >
      <Host colorScheme={theme.scheme} {...ROW_HOST}>
        <Namespace id={props.namespace}>
          <GlassEffectContainer spacing={gap}>
            <VStack
              spacing={gap}
              modifiers={[animation(MORPH, props.strip !== null)]}
            >
              {props.strip}
              <HStack alignment="bottom" spacing={gap}>
                <Attach {...props} />
                <HStack
                  alignment="bottom"
                  spacing={0}
                  modifiers={[
                    frame({ minHeight: hit }),
                    composerGlass(theme, "field"),
                    glassEffectId("field", props.namespace),
                  ]}
                >
                  <RNHostView matchContents={{ vertical: true }}>
                    <View style={{ width }}>
                      <MessageInput
                        value={props.text}
                        onChange={props.onChange}
                        placeholder={props.placeholder}
                        disabled={disabled}
                      />
                    </View>
                  </RNHostView>
                </HStack>
                <GlassSend
                  label={props.sendLabel}
                  enabled={!disabled && props.canSend}
                  onPress={props.onSend}
                />
              </HStack>
            </VStack>
          </GlassEffectContainer>
        </Namespace>
      </Host>
    </View>
  );
}
