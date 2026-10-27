import {
  Button as SwiftButton,
  GlassEffectContainer,
  HStack,
  Image,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityLabel,
  buttonStyle,
  font,
  foregroundStyle,
  frame,
  padding,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import type { ColorValue } from "react-native";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { iosHitArea } from "../../primitives/nativeModifiers";
import { ICONS } from "../../icons";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { chipInk, countInk, removeLabel, type ChipLook } from "../chipLook";
import { useQuietFill } from "../look";
import { iosFill, type IosOutline } from "./iosFill";

/**
 * The fill of a pill (AD0-3, AD0-22): the chosen filter is the flat accent,
 * with no glass and no rim (§0 R-7); every other pill is the surface's inset
 * fill over its Liquid Glass (R-3), so on white it reads as a filled
 * control, as Android's quiet fill does, and not as a bordered pill.
 */
export function pillFill(
  theme: r<Theme>,
  chosen: boolean,
  quiet: r<ColorValue>,
  outline: IosOutline,
): ModifierConfig[] {
  return chosen
    ? iosFill(theme.color.accent.fill, outline, false)
    : iosFill(quiet, outline, true);
}

/** The pill's frame: the chip height of the theme, its words a step in from the ends. */
function pillFrame(theme: r<Theme>): ModifierConfig[] {
  return [
    padding({ horizontal: theme.spacing[3] }),
    frame({ minHeight: theme.size.control.chip }),
  ];
}

/** A pill's glyph and words, and its quieter count. */
function Words(props: r<{ look: ChipLook; theme: Theme }>) {
  const { look, theme } = props;
  const ink = foregroundStyle(chipInk(theme, look));
  const typeface = font(nativeFont("smallButton", "ios"));
  return (
    <>
      {look.icon === undefined ? null : (
        <Image systemName={ICONS[look.icon].ios} modifiers={[typeface, ink]} />
      )}
      <SwiftText modifiers={[typeface, ink]}>{look.label}</SwiftText>
      {look.count === undefined ? null : (
        <SwiftText
          modifiers={[typeface, foregroundStyle(countInk(theme, look))]}
        >
          {look.count}
        </SwiftText>
      )}
    </>
  );
}

/** A filter pill: one press, its glass or the chosen accent around its words. */
function FilterPill(props: r<{ look: ChipLook; quiet: ColorValue }>) {
  const theme = useTheme();
  const { look } = props;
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
      ]}
    >
      <HStack
        spacing={theme.spacing[1]}
        modifiers={[
          ...pillFrame(theme),
          ...pillFill(theme, chosen, props.quiet, "capsule"),
        ]}
      >
        <Words look={look} theme={theme} />
      </HStack>
    </SwiftButton>
  );
}

/**
 * An entry: one glass pill with its words and, inside it at the end, the one
 * remove mark (AD0-24, AD0-101), the grey filled circle-x at the size of the
 * words. The words press the entry (or remove it, when it has no press of
 * its own); the mark removes it.
 */
function EntryPill(props: r<{ look: ChipLook; quiet: ColorValue }>) {
  const theme = useTheme();
  const { look } = props;
  const onRemove = look.onRemove ?? (() => undefined);
  const onPress = look.onPress ?? onRemove;
  const typeface = font(nativeFont("smallButton", "ios"));
  return (
    <HStack
      spacing={theme.spacing[1]}
      modifiers={[
        ...pillFrame(theme),
        ...pillFill(theme, false, props.quiet, "capsule"),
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
          modifiers={[typeface, foregroundStyle(theme.color.text.secondary)]}
        />
      </SwiftButton>
    </HStack>
  );
}

/**
 * The SwiftUI part of a pill that takes a press, for a host of its own
 * (`IosChip`) or the chip bar's one glass container: a filter, its glass
 * tinted with the surface's inset fill or, chosen, the flat accent; or an
 * entry with its remove mark inside it.
 */
export function SwiftChipPart(props: r<{ look: ChipLook }>) {
  const quiet = useQuietFill(useTheme());
  return props.look.onRemove === undefined ? (
    <FilterPill look={props.look} quiet={quiet} />
  ) : (
    <EntryPill look={props.look} quiet={quiet} />
  );
}

/** A pill that takes a press, in a host of its own, as wide as its words. */
export function IosChip(props: r<{ look: ChipLook; layout: Layout }>) {
  const theme = useTheme();
  return (
    <NativeHost layout={props.layout} matchContents>
      <GlassEffectContainer spacing={theme.spacing[1]}>
        <SwiftChipPart look={props.look} />
      </GlassEffectContainer>
    </NativeHost>
  );
}
