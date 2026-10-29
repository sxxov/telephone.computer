import { HStack, Host, Spacer } from "@expo/ui/swift-ui";
import { frame } from "@expo/ui/swift-ui/modifiers";
import { useCallback, useContext, useMemo, useRef, useState } from "react";
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { MessageInput } from "../../../fields/MessageInput";
import {
  fieldHeight,
  fieldPadding,
  firstFrameLines,
} from "../../../fields/messageLines";
import { SwiftMenuPart } from "../../../overlays/native/MenuIos";
import { menuSpec } from "../../../overlays/native/menuItems";
import { useTheme } from "../../../theme/useTheme";
import { FieldGrowthContext, useFieldGrowth } from "../fieldGrowth";
import { attachForm } from "./attach";
import { composerGlass, GlassAttachOff, GlassSend } from "./glass";
import type { ComposerRowProps } from "./types";

/** The row's host: the whole box the field and its glass are drawn in, and out of the keyboard's way. */
const ROW_HOST = {
  ignoreSafeArea: "keyboard",
  style: StyleSheet.absoluteFill,
} as const;

/** A flexible frame that takes whatever room the host offers: a finite stand-in for SwiftUI's `.infinity`, which a modifier's number cannot carry. */
const ALL_ROOM = 10_000;

/** The Attach part: the system menu on a glass circle, or the same circle switched off. */
function Attach(
  props: r<Pick<ComposerRowProps, "attach" | "disabled" | "pending">>,
) {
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
 * (Attach and Send) and the gaps between the pieces. The text view is a React
 * Native view over the glass, laid out at the width it is given.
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
 * The glass the row draws, in one SwiftUI host that fills the box: (+), the field's rounded rectangle, which takes all the room
 * between the buttons and the box's whole height, and Send, each 8 pt from the next and standing on the box's bottom. It is not a
 * `GlassEffectContainer`: the container morphs its shapes to a new layout, so a field that collapsed on a send dragged (+) and Send
 * 46 pt below their line and eased them back (C150: nothing jumps on sending; frames in W4-COMPOSER-3); without it the buttons stay on
 * the bottom line while the box shrinks.
 */
function RowGlass(
  props: r<
    Pick<
      ComposerRowProps,
      "attach" | "canSend" | "disabled" | "onSend" | "pending" | "sendLabel"
    >
  >,
) {
  const theme = useTheme();
  const hit = theme.size.hit;
  const gap = theme.layout.item;
  const disabled = props.disabled === true;
  return (
    <Host colorScheme={theme.scheme} {...ROW_HOST}>
      <HStack
        alignment="bottom"
        spacing={gap}
        modifiers={[
          frame({
            maxWidth: ALL_ROOM,
            maxHeight: ALL_ROOM,
            alignment: "bottom",
          }),
        ]}
      >
        <Attach {...props} />
        <HStack
          spacing={0}
          modifiers={[
            frame({
              minHeight: hit,
              maxWidth: ALL_ROOM,
              maxHeight: ALL_ROOM,
            }),
            composerGlass(theme, "field"),
          ]}
        >
          <Spacer />
        </HStack>
        <GlassSend
          label={props.sendLabel}
          enabled={!disabled && props.canSend}
          onPress={props.onSend}
        />
      </HStack>
    </Host>
  );
}

/**
 * The glass element, made again only when what it draws changes: a keystroke, the text's clearing at a send and every render of the row
 * would otherwise hand the SwiftUI host new modifier lists and a new tree to diff in the frames the field is moving in. What it calls
 * (Send, an Attach item) is read from the latest props at the press.
 */
function useGlass(props: r<ComposerRowProps>) {
  const latest = useRef(props);
  latest.current = props;
  const send = useCallback(() => latest.current.onSend(), []);
  const select = useCallback(
    (key: string) => latest.current.attach?.onSelect(key),
    [],
  );
  const { attach } = props;
  const items = attach === undefined ? "" : attach.items.map(itemKey).join("|");
  return useMemo(
    () => (
      <RowGlass
        disabled={props.disabled === true}
        pending={props.pending === true}
        canSend={props.canSend}
        sendLabel={props.sendLabel}
        onSend={send}
        {...(attach === undefined
          ? {}
          : {
              attach: {
                label: attach.label,
                items: attach.items,
                onSelect: select,
              },
            })}
      />
    ),
    [
      props.disabled,
      props.pending,
      props.canSend,
      props.sendLabel,
      attach?.label,
      items,
      send,
      select,
    ],
  );
}

const itemKey = (item: r<{ key: string }>) => item.key;

/**
 * iOS (OWN-2, T16, C150): the row is Liquid Glass, the system's, in one SwiftUI host: (+), the field and Send, each its own glass
 * shape 8 pt from the next, in no shared glass container (see `RowGlass`). The field's text view is React Native's, over the glass, and holds its text only (C145: no refine glyph).
 *
 * The field grows line by line as Messages and WhatsApp do, on the UI thread: its height is one value (`grown`, the dock's
 * `FieldGrowthContext`) written on a spring, and the box the host and the text view are drawn in follows it in that frame, so the glass,
 * the text and everything the dock draws around them move together, never a frame apart and never in a jump. The text view is
 * always as tall as its most lines and the box clips it: a new line is already there when the box grows to it, where a view
 * as tall as its lines scrolled to the line and the glass caught up after. The box grows upward from the row's bottom, out of the
 * row's own layout height (one line), so nothing the screen measures changes with a keystroke; the list's room and the strip follow
 * the same value on their own. Without a dock the row's layout takes the growth itself.
 *
 * The host takes the box's whole size and never the strip's or the sheet's (they are above it, UL-71-PUSH-5 N1). It ignores the
 * keyboard's safe area: the dock rides on the keyboard by its own transform (the floating layer), and SwiftUI keeping clear of the
 * keyboard as well lifted the row a second time, 22 pt above its gap (AD4-11's keyboard case). The system's soft scroll edge under
 * the dock (`ComposerDock`) keeps crisp words from lensing through the glass.
 */
export function ComposerRowIos(props: r<ComposerRowProps>) {
  const theme = useTheme();
  const hit = theme.size.hit;
  const gap = theme.layout.item;
  const disabled = props.disabled === true;
  const window = useWindowDimensions();
  const docked = useContext(FieldGrowthContext);
  // The field's growth for the draft it opens with, so a row without a dock is laid out whole in its first frame.
  const opening = useSharedValue(
    fieldHeight(
      theme,
      window.fontScale,
      firstFrameLines(theme, window, props.text),
      0,
    ),
  );
  const moving = useSharedValue(false);
  const own = useMemo(() => ({ grown: opening, moving }), [opening, moving]);
  const field = docked ?? own;
  const grown = field.grown;
  const grow = useFieldGrowth(field);
  // The row's width, read from its own layout; until then, the window less the margins it floats in.
  const [row, setRow] = useState(window.width - 2 * theme.spacing[4]);
  const attach = attachForm(props) !== "none";
  const width = textWidth(row, { hit, gap, attach });
  // An emptied field is a send (or a clear): its room goes in that frame, with the message the timeline takes; typing and deleting move on the spring.
  const sent = props.text === "";
  const glass = useGlass(props);
  const grows = useCallback(
    (lines: number) =>
      grow(fieldHeight(theme, window.fontScale, lines, 0), sent),
    [grow, theme, window.fontScale, sent],
  );
  const box = useAnimatedStyle(() => ({ height: hit + grown.get() }));
  const flow = useAnimatedStyle(() => ({
    height: hit + (docked === null ? grown.get() : 0),
  }));
  return (
    <Animated.View
      style={[{ alignSelf: "stretch" }, flow]}
      onLayout={(event: r<LayoutChangeEvent>) => {
        setRow(event.nativeEvent.layout.width);
      }}
    >
      <Animated.View
        style={[{ position: "absolute", left: 0, right: 0, bottom: 0 }, box]}
      >
        {glass}
        <View
          style={{
            position: "absolute",
            left: attach ? hit + gap : 0,
            top: 0,
            // The clip ends where the last line's room does: a line the field has not grown to is not seen in the padding below the last.
            bottom: fieldPadding(theme),
            width,
            overflow: "hidden",
          }}
        >
          <MessageInput
            value={props.text}
            onChange={props.onChange}
            placeholder={props.placeholder}
            disabled={disabled}
            {...(props.focusAsks === undefined
              ? {}
              : { focusAsks: props.focusAsks })}
            {...(props.onLinesRead === undefined
              ? {}
              : { onRead: props.onLinesRead })}
            onLines={grows}
          />
        </View>
      </Animated.View>
    </Animated.View>
  );
}
