import {
  Button as SwiftButton,
  HStack,
  Image,
  RNHostView,
  Text as SwiftText,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  onGeometryChange,
  padding,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import {
  ArrivalInk,
  useArrival,
  useInsertSpring,
  wordsFade,
} from "../../feedback/arrival";
import { Pending } from "../../feedback/pending";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { iosHitArea } from "../../primitives/nativeModifiers";
import { ICONS } from "../../icons";
import type { Theme } from "../../theme/theme";
import { symbolFont } from "../../symbols";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { chipInk, countInk, removeLabel, type ChipLook } from "../chipLook";
import { iosGlass, type IosOutline } from "./iosGlass";

/**
 * The glass of a pill (C147, §0 R-3): the chosen filter is the accent's
 * tinted glass (§0 R-7), every other pill plain Liquid Glass, so on white and
 * on black it reads as a control floating above the page. `interactive` is
 * off for an entry, whose own marks take the touch.
 */
export function pillGlass(
  theme: r<Theme>,
  chosen: boolean,
  outline: r<IosOutline>,
  interactive = true,
): ModifierConfig[] {
  return iosGlass({
    outline,
    interactive,
    ...(chosen ? { tint: theme.color.accent.fill } : {}),
  });
}

/** How many figures wide a pill's count slot is: none, the ink's one (a count not known yet), or the digits of the count. The width a pill's count takes changes with it. */
export function countRoom(look: r<ChipLook>): number {
  if (look.countPending === true) return 1;
  return look.count === undefined ? 0 : look.count.length + 1;
}

/** The pill's frame: the chip height of the theme, its words a step in from the ends. */
function pillFrame(theme: r<Theme>): ModifierConfig[] {
  return [
    // The words keep a margin above and below at every text size: the capsule is at least the chip height and grows with the words (the largest text crowded it).
    padding({ horizontal: theme.spacing[3], vertical: theme.spacing[1.5] }),
    frame({ minHeight: theme.size.control.chip }),
  ];
}

/**
 * A pill's quieter count, or while it is on its way its ink, one figure wide (a pill whose count is known never draws
 * it, so the ink is the narrowest a count is; the pill grows on a spring if more digits arrive), cross-fading into it
 * in place (`useArrival`).
 */
function Count(
  props: r<{ look: ChipLook; theme: Theme; typeface: ReturnType<typeof font> }>,
) {
  const { look, theme } = props;
  const arrival = useArrival(look.countPending === true);
  if (look.count === undefined && look.countPending !== true && arrival.plain)
    return null;
  const words = (
    <SwiftText
      modifiers={[
        props.typeface,
        foregroundStyle(countInk(theme, look)),
        ...wordsFade(arrival),
      ]}
    >
      {look.count ?? "0"}
    </SwiftText>
  );
  if (arrival.plain) return words;
  return (
    <ZStack>
      {words}
      {arrival.inked && (
        <RNHostView matchContents>
          <ArrivalInk fade={arrival.fade}>
            <Pending.Value chars={1} textStyle="smallButton" />
          </ArrivalInk>
        </RNHostView>
      )}
    </ZStack>
  );
}

/** A pill's glyph and words, and its quieter count. */
function Words(props: r<{ look: ChipLook; theme: Theme }>) {
  const { look, theme } = props;
  const ink = foregroundStyle(chipInk(theme, look));
  const typeface = font(nativeFont("smallButton", "ios"));
  return (
    <>
      {look.icon === undefined ? null : (
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[symbolFont("smallButton"), ink]}
        />
      )}
      <SwiftText modifiers={[typeface, ink]}>{look.label}</SwiftText>
      <Count look={look} theme={theme} typeface={typeface} />
    </>
  );
}

/** A filter pill: one press, its plain glass or the chosen accent's tinted glass around its words. */
function FilterPill(
  props: r<{ look: ChipLook; onEdge?: (right: number) => void }>,
) {
  const theme = useTheme();
  const { look } = props;
  // A count arriving changes the pill's width: one short spring of the pill (inside a bar, of the pills after it), the digits cross-fading.
  const grow = useInsertSpring(countRoom(look));
  const onPress = look.onPress ?? (() => undefined);
  const chosen = look.selected === true;
  return (
    <SwiftButton
      onPress={onPress}
      modifiers={[
        buttonStyle("plain"),
        ...(chosen ? [accessibilityAddTraits(["isSelected"])] : []),
        accessibilityLabel(look.accessibilityLabel),
        ...iosHitArea(theme.size.hit, onPress, true),
        // The pill's trailing edge in the window, for the bar that covers the pills after it while they arrive (`Filters`).
        ...(props.onEdge === undefined
          ? []
          : [
              onGeometryChange((frame: r<{ x: number; width: number }>) =>
                props.onEdge?.(frame.x + frame.width),
              ),
            ]),
      ]}
    >
      <HStack
        spacing={theme.spacing[1]}
        modifiers={[
          ...pillFrame(theme),
          ...pillGlass(theme, chosen, "capsule"),
          ...grow,
        ]}
      >
        <Words look={look} theme={theme} />
      </HStack>
    </SwiftButton>
  );
}

/**
 * An entry: one pill with its words and, inside it at the end, the one
 * remove mark (AD0-24, AD0-101), the grey filled circle-x at the size of the
 * words. The words press the entry (or remove it, when it has no press of
 * its own); the mark removes it.
 */
function EntryPill(props: r<{ look: ChipLook }>) {
  const theme = useTheme();
  const { look } = props;
  const onRemove = look.onRemove ?? (() => undefined);
  const onPress = look.onPress ?? onRemove;
  return (
    <HStack
      spacing={theme.spacing[1]}
      modifiers={[
        ...pillFrame(theme),
        ...pillGlass(theme, false, "capsule", false),
      ]}
    >
      <SwiftButton
        onPress={onPress}
        modifiers={[
          buttonStyle("plain"),
          accessibilityLabel(look.accessibilityLabel),
        ]}
      >
        <HStack spacing={theme.spacing[1]}>
          <Words look={look} theme={theme} />
        </HStack>
      </SwiftButton>
      <SwiftButton
        onPress={onRemove}
        modifiers={[
          buttonStyle("plain"),
          accessibilityLabel(removeLabel(look)),
        ]}
      >
        <Image
          systemName={ICONS.remove.ios}
          modifiers={[
            symbolFont("smallButton"),
            foregroundStyle(theme.color.text.secondary),
          ]}
        />
      </SwiftButton>
    </HStack>
  );
}

/**
 * The SwiftUI part of a pill that takes a press, for a host of its own
 * (`IosChip`) or the chip bar's one row: a filter in plain glass
 * or, chosen, the accent's tinted glass; or an entry with its remove mark inside it.
 */
export function SwiftChipPart(
  props: r<{ look: ChipLook; onEdge?: (right: number) => void }>,
) {
  return props.look.onRemove === undefined ? (
    <FilterPill
      look={props.look}
      {...(props.onEdge === undefined ? {} : { onEdge: props.onEdge })}
    />
  ) : (
    <EntryPill look={props.look} />
  );
}

/** A pill that takes a press, in a host of its own, as wide as its words. */
export function IosChip(props: r<{ look: ChipLook; layout: Layout }>) {
  return (
    <NativeHost layout={props.layout} matchContents>
      <SwiftChipPart look={props.look} />
    </NativeHost>
  );
}
