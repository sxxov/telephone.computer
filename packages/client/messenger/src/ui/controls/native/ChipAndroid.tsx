import {
  AssistChip,
  FilterChip,
  Icon as ComposeIcon,
  IconButton as ComposeIconButton,
  InputChip,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { semantics } from "@expo/ui/jetpack-compose/modifiers";
import type { ImageSourcePropType } from "react-native";
import { NativeHost } from "../../components/NativeHost";
import type { Layout } from "../../components/layout";
import { useNativeSymbol } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { chipInk, removeLabel, type ChipLook } from "../chipLook";

type Glyphs = {
  icon: ImageSourcePropType | null;
  close: ImageSourcePropType | null;
};

/** The pill's words, in the chip's label style (labelLarge). */
function Words(props: r<{ label: string }>) {
  return (
    <ComposeText
      maxLines={1}
      overflow="ellipsis"
      style={nativeFont("smallButton", "android")}
    >
      {props.label}
    </ComposeText>
  );
}

/** A glyph in a chip's slot, at the chip icon size (18 dp); Material tints it. */
function Glyph(props: r<{ source: ImageSourcePropType | null; theme: Theme }>) {
  if (props.source === null) return null;
  return (
    <ComposeIcon
      // Compose reads the drawn symbol and never writes it; `r<>` only marks it readonly here.
      source={props.source as ImageSourcePropType}
      size={props.theme.size.icon.chip.glyph}
    />
  );
}

/** A filter: Material's filter chip, the chosen one in the accent (§0 R-7, C135), the rest outlined. */
function Filter(props: r<{ look: ChipLook; glyphs: Glyphs; theme: Theme }>) {
  const { look, theme } = props;
  const onAccent = theme.color.text.onAccent;
  return (
    <FilterChip
      selected={look.selected === true}
      {...(look.onPress === undefined ? {} : { onClick: look.onPress })}
      colors={{
        selectedContainerColor: theme.color.accent.fill,
        selectedLabelColor: onAccent,
        selectedLeadingIconColor: onAccent,
      }}
      modifiers={[semantics({ contentDescription: look.accessibilityLabel })]}
    >
      <FilterChip.Label>
        <Words label={look.label} />
      </FilterChip.Label>
      {props.glyphs.icon === null ? null : (
        <FilterChip.LeadingIcon>
          <Glyph source={props.glyphs.icon} theme={theme} />
        </FilterChip.LeadingIcon>
      )}
    </FilterChip>
  );
}

/** An entry with its remove mark: Material's input chip, whose trailing mark removes it. */
function Entry(props: r<{ look: ChipLook; glyphs: Glyphs; theme: Theme }>) {
  const { look, theme } = props;
  const onRemove = look.onRemove ?? (() => undefined);
  return (
    <InputChip
      onClick={look.onPress ?? onRemove}
      modifiers={[semantics({ contentDescription: look.accessibilityLabel })]}
    >
      <InputChip.Label>
        <Words label={look.label} />
      </InputChip.Label>
      <InputChip.TrailingIcon>
        <ComposeIconButton
          onClick={onRemove}
          modifiers={[semantics({ contentDescription: removeLabel(look) })]}
        >
          <Glyph source={props.glyphs.close} theme={theme} />
        </ComposeIconButton>
      </InputChip.TrailingIcon>
    </InputChip>
  );
}

/** An action ("Clear"): Material's assist chip, red when it loses something (R3-58). */
function Action(props: r<{ look: ChipLook; glyphs: Glyphs; theme: Theme }>) {
  const { look, theme } = props;
  const ink = chipInk(theme, look);
  return (
    <AssistChip
      {...(look.onPress === undefined ? {} : { onClick: look.onPress })}
      colors={{ labelColor: ink, leadingIconContentColor: ink }}
      modifiers={[semantics({ contentDescription: look.accessibilityLabel })]}
    >
      <AssistChip.Label>
        <Words label={look.label} />
      </AssistChip.Label>
      {props.glyphs.icon === null ? null : (
        <AssistChip.LeadingIcon>
          <Glyph source={props.glyphs.icon} theme={theme} />
        </AssistChip.LeadingIcon>
      )}
    </AssistChip>
  );
}

/**
 * The Compose part of a pill that takes a press, for a host of its own
 * (`AndroidChip`) or the chip bar's one row: a filter chip for a filter, an
 * input chip for a removable entry, an assist chip for an action. Material
 * grows each one's touch target to 48 dp.
 */
export function ComposeChipPart(props: r<{ look: ChipLook }>) {
  const theme = useTheme();
  const { look } = props;
  const size = theme.size.icon.chip.glyph;
  const glyphs: Glyphs = {
    icon: useNativeSymbol(look.icon ?? "add", size, "foreground").android,
    close: useNativeSymbol("close", size, "foreground").android,
  };
  const shown: Glyphs = {
    icon: look.icon === undefined ? null : glyphs.icon,
    close: glyphs.close,
  };
  if (look.onRemove !== undefined)
    return <Entry look={look} glyphs={shown} theme={theme} />;
  if (look.selected !== undefined)
    return <Filter look={look} glyphs={shown} theme={theme} />;
  return <Action look={look} glyphs={shown} theme={theme} />;
}

/** A pill that takes a press, in a host of its own: as wide as its words, the 48 dp touch target tall. */
export function AndroidChip(props: r<{ look: ChipLook; layout: Layout }>) {
  const theme = useTheme();
  return (
    <NativeHost
      layout={props.layout}
      minHeight={theme.size.hit}
      matchContents={{ horizontal: true }}
    >
      <ComposeChipPart look={props.look} />
    </NativeHost>
  );
}
