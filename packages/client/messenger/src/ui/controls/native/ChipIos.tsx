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
  buttonBorderShape,
  buttonStyle,
  controlSize,
  font,
  foregroundStyle,
  tint,
  type ModifierConfig,
} from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { iosHitArea } from "../../primitives/nativeModifiers";
import { ICONS } from "../../icons";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { chipInk, removeLabel, type ChipLook } from "../chipLook";

/** The modifiers of a pill's capsule: glass, or the accent's prominent glass for the chosen filter (§0 R-7). */
function pillModifiers(
  theme: r<Theme>,
  look: r<ChipLook>,
  onPress: () => void,
): ModifierConfig[] {
  const chosen = look.selected === true;
  return [
    buttonStyle(chosen ? "glassProminent" : "glass"),
    buttonBorderShape("capsule"),
    controlSize("small"),
    ...(chosen
      ? [tint(theme.color.accent.fill), accessibilityAddTraits(["isSelected"])]
      : []),
    accessibilityLabel(look.accessibilityLabel),
    ...iosHitArea(theme.size.hit, onPress, true),
  ];
}

/**
 * The SwiftUI part of a pill that takes a press, for a host of its own
 * (`IosChip`) or the chip bar's one glass container: a small glass capsule
 * with its glyph and words, and a glass remove mark beside it for an entry.
 */
export function SwiftChipPart(props: r<{ look: ChipLook }>) {
  const theme = useTheme();
  const { look } = props;
  const onPress = look.onPress ?? look.onRemove ?? (() => undefined);
  const ink = foregroundStyle(chipInk(theme, look));
  const typeface = font(nativeFont("smallButton", "ios"));
  const pill = (
    <SwiftButton
      onPress={onPress}
      {...(look.tone === "destructive" ? { role: "destructive" as const } : {})}
      modifiers={pillModifiers(theme, look, onPress)}
    >
      <HStack spacing={theme.spacing[1]}>
        {look.icon === undefined ? null : (
          <Image
            systemName={ICONS[look.icon].ios}
            modifiers={[typeface, ink]}
          />
        )}
        <SwiftText modifiers={[typeface, ink]}>{look.label}</SwiftText>
      </HStack>
    </SwiftButton>
  );
  if (look.onRemove === undefined || look.onPress === undefined) return pill;
  return (
    <HStack spacing={theme.spacing[1]}>
      {pill}
      <SwiftButton
        onPress={look.onRemove}
        modifiers={[
          buttonStyle("glass"),
          buttonBorderShape("circle"),
          controlSize("small"),
          accessibilityLabel(removeLabel(look)),
          ...iosHitArea(theme.size.hit, look.onRemove, true),
        ]}
      >
        <Image
          systemName={ICONS.close.ios}
          modifiers={[typeface, foregroundStyle(theme.color.text.secondary)]}
        />
      </SwiftButton>
    </HStack>
  );
}

/** A pill that takes a press, in a host of its own, as wide as its words; its glass merges with its remove mark's. */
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
