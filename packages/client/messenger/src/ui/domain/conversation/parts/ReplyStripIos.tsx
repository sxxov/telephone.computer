import { HStack, RNHostView, Text as SwiftText } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  glassEffectId,
  onTapGesture,
} from "@expo/ui/swift-ui/modifiers";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { Pressable, View } from "react-native";
import { IconButton } from "../../../controls/IconButton";
import { Icon } from "../../../primitives/Icon";
import { useGlyphBox } from "../../../primitives/iconSize";
import { nativeFont } from "../../../theme/typeStyles";
import { useTheme } from "../../../theme/useTheme";
import { composerGlass } from "../composer/glass";
import { StripSlotContext, type StripSlot } from "../composer/stripSlot";
import {
  Clone,
  Pressing,
  QuoteBar,
  useRowBox,
  type ReplyStripProps,
} from "./ReplyStripParts";

/** The glass count hugs its digit (OWN-2): a capsule this high, not the near-black disc the Android count is. */
const COUNT_SIDE = 24;

/**
 * The count as the system draws it (OWN-2, T16): a glass capsule tinted with the accent in the strip's own container,
 * the very tint Send takes while it can send, so it shows the system's edge and lands on Send's tone in both looks.
 * It is a shape of the SwiftUI host, so a press on it brings the sheet up as a press on the strip does.
 */
function GlassCount(props: r<{ count: number; onPress: (() => void) | null }>) {
  const theme = useTheme();
  const side = COUNT_SIDE;
  return (
    <SwiftText
      modifiers={[
        font(nativeFont("caption", "ios", { strong: true })),
        foregroundStyle(theme.color.text.onAccent),
        frame({ width: side, height: side }),
        composerGlass(theme, "circle", { tint: theme.color.accent.fill }),
        ...(props.onPress === null ? [] : [onTapGesture(props.onPress)]),
      ]}
    >
      {String(props.count)}
    </SwiftText>
  );
}

/** The width the strip's controls take on iOS: what is left of the strip is the clone's. */
function useIosParts(props: r<ReplyStripProps>, width: number) {
  const theme = useTheme();
  const chevron = useGlyphBox("iconButtonSmall");
  const gap = theme.spacing[3];
  const chip = props.expand !== null && props.count > 0;
  const right = (props.expand === null ? 0 : chevron + gap) + theme.size.hit;
  const left = width - right - gap - (chip ? COUNT_SIDE + gap : 0);
  return { gap, chip, right, left: Math.max(theme.size.hit, left) };
}

/**
 * The strip's shape in the composer's host (OWN-2, T13, T16): the system's Liquid Glass, a rounded rectangle with the
 * field's corners across the composer's width, with the count a glass chip of the same container, tinted as Send is,
 * between the clone and the trailing controls. It sits in the row's own glass container with an id of its own, so
 * inserting it makes the system morph it out of the field on one spring and removing it morph it back in. The clone and
 * the controls are React Native's inside the glass, each laid out at the width the strip leaves it: a React Native view
 * in a SwiftUI host is laid out at the width it is given.
 */
function GlassStrip(props: r<ReplyStripProps & { slot: StripSlot }>) {
  const theme = useTheme();
  const parts = useIosParts(props, props.slot.width);
  const box = useRowBox();
  const open = props.expand?.onPress ?? null;
  return (
    <HStack
      spacing={parts.gap}
      modifiers={[
        composerGlass(theme, "field"),
        glassEffectId("strip", props.slot.namespace),
      ]}
    >
      <RNHostView matchContents>
        <View style={{ width: parts.left }}>
          <Pressing strip={props} box={box}>
            <Icon name="reply" size="iconButtonSmall" />
            <QuoteBar />
            <Clone {...props} />
          </Pressing>
        </View>
      </RNHostView>
      {parts.chip && <GlassCount count={props.count} onPress={open} />}
      <RNHostView matchContents>
        <View
          style={{
            width: parts.right,
            flexDirection: "row",
            alignItems: "center",
            gap: parts.gap,
          }}
        >
          {open !== null && (
            // The chevron presses as the rest of the strip does; the strip's own press is what a screen reader reads.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Expand"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              onPress={open}
            >
              <Icon name="up" size="iconButtonSmall" tone="secondary" />
            </Pressable>
          )}
          <IconButton
            icon="close"
            emphasis="tertiary"
            size="small"
            accessibilityLabel={props.closeLabel}
            onPress={props.onClose}
          />
        </View>
      </RNHostView>
    </HStack>
  );
}

/**
 * iOS: the reply's strip draws nothing in React Native's tree. It hands the composer its SwiftUI shape (`StripSlot`),
 * which the composer draws in its one host above the row, and takes it back when the reply ends (`leaving` is the
 * reply having ended: the glass goes back into the field at once, the screen only holds the element a little longer).
 * What the shape shows is read from the latest props at the time it is made, so a press always acts on the current
 * reply.
 */
export function ReplyStripIos(props: r<ReplyStripProps>): ReactNode {
  const slot = useContext(StripSlotContext);
  const latest = useRef(props);
  latest.current = props;
  const shown = props.leaving !== true;
  const { name, text, count } = props;
  const label = props.expand?.label;
  const expandable = props.expand !== null;
  const width = slot?.width ?? 0;
  useLayoutEffect(() => {
    if (slot === null) return;
    if (!shown || width === 0) {
      slot.place(null);
      return;
    }
    const now = latest.current;
    slot.place(
      <GlassStrip
        {...now}
        slot={slot}
        expand={
          now.expand === null
            ? null
            : {
                label: now.expand.label,
                onPress: () => latest.current.expand?.onPress(),
              }
        }
        onClose={() => latest.current.onClose()}
      />,
    );
  }, [
    slot?.place,
    slot?.namespace,
    shown,
    width,
    name,
    text,
    count,
    label,
    expandable,
  ]);
  // Gone with the strip: the glass goes back into the field.
  useEffect(() => () => slot?.place(null), [slot?.place]);
  return null;
}
