import {
  GlassEffectContainer,
  HStack,
  Host,
  RNHostView,
} from "@expo/ui/swift-ui";
import { background, frame, shapes } from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import {
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { iconLook, SwiftIconButton } from "../../../controls/IconButton";
import { useQuietFill } from "../../../controls/look";
import { MessageInput } from "../../../fields/MessageInput";
import { SwiftMenuPart } from "../../../overlays/native/MenuIos";
import { menuSpec } from "../../../overlays/native/menuItems";
import { useTheme } from "../../../theme/useTheme";
import { attachForm, NOTHING } from "./attach";
import type { ComposerRowProps } from "./types";

/** The row's host: as tall as its field, across the row, and out of the keyboard's way. */
const ROW_HOST = {
  matchContents: { vertical: true },
  ignoreSafeArea: "keyboard",
  style: { alignSelf: "stretch" },
} as const;

/** The Attach part: the system menu on the kit's flat circle, or the same circle switched off. */
function Attach(props: r<ComposerRowProps>) {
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
    />
  ) : (
    <SwiftIconButton
      look={iconLook({
        icon: "add",
        accessibilityLabel: attach.label,
        onPress: NOTHING,
        disabled: true,
      })}
    />
  );
}

/**
 * The room the field's text has: the row less the round buttons beside it
 * (Attach, the refine glyph inside the capsule, Send) and the gaps between
 * the pieces. A React Native view in a SwiftUI host is laid out at the width
 * it is given, so a field that only flexes stays as wide as its placeholder
 * and wraps every word (DR-09).
 */
function textWidth(
  row: number,
  roles: r<{ hit: number; gap: number; attach: boolean; refine: boolean }>,
): number {
  const buttons = 1 + (roles.attach ? 1 : 0) + (roles.refine ? 1 : 0);
  const gaps = roles.attach ? 2 : 1;
  return Math.max(roles.hit, row - buttons * roles.hit - gaps * roles.gap);
}

/**
 * iOS: the row is one group in one SwiftUI host, so its pieces are laid out
 * together: the Attach button (the kit's flat circle with the system menu),
 * the field on an opaque inset fill with the refine glyph inside it (the text
 * input is React Native's, hosted in the field), and Send as the prominent
 * button. The host takes its height from the field, which grows with what is
 * typed. It ignores the keyboard's safe area: the dock rides on the keyboard by
 * its own transform (the floating layer), and SwiftUI keeping clear of the
 * keyboard as well, from the row's untransformed place, lifted the row a second
 * time, 22 pt above its gap (AD4-11's keyboard case).
 */
export function ComposerRowIos(props: r<ComposerRowProps>) {
  const theme = useTheme();
  const { refine } = props;
  const hit = theme.size.hit;
  const gap = theme.layout.item;
  const disabled = props.disabled === true;
  const field = useQuietFill(theme);
  const window = useWindowDimensions();
  // The row's width, read from its own layout; until then, the window less the margins it floats in.
  const [row, setRow] = useState(window.width - 2 * theme.spacing[3]);
  const width = textWidth(row, {
    hit,
    gap,
    attach: attachForm(props) !== "none",
    refine: refine !== undefined,
  });
  return (
    <View
      onLayout={(event: r<LayoutChangeEvent>) =>
        setRow(event.nativeEvent.layout.width)
      }
    >
      <Host colorScheme={theme.scheme} {...ROW_HOST}>
        <GlassEffectContainer spacing={gap}>
          <HStack alignment="bottom" spacing={gap}>
            <Attach {...props} />
            <HStack
              alignment="bottom"
              spacing={0}
              modifiers={[
                frame({ minHeight: hit }),
                // An opaque inset field like every other: text scrolled behind a glass one read through it (AD1-1, AD1-26).
                background(
                  field,
                  shapes.roundedRectangle({
                    cornerRadius: theme.radius.messageField,
                  }),
                ),
              ]}
            >
              <RNHostView matchContents={{ vertical: true }}>
                <View style={{ width }}>
                  <MessageInput
                    value={props.text}
                    onChange={props.onChange}
                    placeholder={props.placeholder}
                    disabled={disabled}
                    beforeAccessory={refine !== undefined}
                  />
                </View>
              </RNHostView>
              {refine === undefined ? null : (
                <SwiftIconButton
                  look={iconLook({
                    icon: "wand",
                    emphasis: "tertiary",
                    accessibilityLabel: refine.label,
                    onPress: refine.onPress ?? NOTHING,
                    disabled: disabled || refine.onPress === null,
                  })}
                />
              )}
            </HStack>
            <SwiftIconButton
              look={iconLook({
                icon: "send",
                emphasis: "primary",
                accessibilityLabel: props.sendLabel,
                onPress: props.onSend,
                disabled: disabled || !props.canSend,
              })}
            />
          </HStack>
        </GlassEffectContainer>
      </Host>
    </View>
  );
}
