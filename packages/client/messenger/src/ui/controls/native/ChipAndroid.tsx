import {
  AssistChip,
  Icon as ComposeIcon,
  InputChip,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { clickable, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { useContext } from "react";
import type { ImageSourcePropType } from "react-native";
import { ChipView } from "../../../../modules/material-expressive";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import {
  resolveSurface,
  SurfaceContext,
} from "../../primitives/surfaceContext";
import { useNativeSymbol } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { chipInk, removeLabel, type ChipLook } from "../chipLook";
import { useModuleIcon } from "../look";

const NOTHING = () => undefined;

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

/**
 * A filter: Material's filter chip from the app's module, in the full (pill)
 * shape with no outline (§0 R-7): the chosen one in the accent (C135), the
 * rest a quiet fill, the inset tone of the surface the pill sits on.
 */
function Filter(props: r<{ look: ChipLook; icon: string; theme: Theme }>) {
  const { look, theme } = props;
  const quiet = resolveSurface(
    theme,
    useContext(SurfaceContext),
    "inset",
    undefined,
  ).fill;
  return (
    <ChipView
      label={look.label}
      icon={props.icon}
      selected={look.selected === true}
      description={look.accessibilityLabel}
      containerColor={quiet}
      contentColor={theme.color.text.primary}
      selectedContainerColor={theme.color.accent.fill}
      selectedContentColor={theme.color.text.onAccent}
      onChipPress={look.onPress ?? NOTHING}
    />
  );
}

/**
 * An entry with its remove mark: Material's input chip, whose trailing mark
 * removes it; the chip itself removes it too when it has no press of its own.
 */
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
      {props.glyphs.close === null ? null : (
        <InputChip.TrailingIcon>
          {/* A mark the chip's height, not an icon button, which would grow the chip to its 48 dp target. */}
          <ComposeIcon
            source={props.glyphs.close as ImageSourcePropType}
            size={theme.size.icon.chip.glyph}
            modifiers={[
              clickable(onRemove),
              semantics({ contentDescription: removeLabel(look) }),
            ]}
          />
        </InputChip.TrailingIcon>
      )}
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
 * (`AndroidChip`) or the chip bar's one row: a pill-shaped filter chip for a
 * filter (the app's module), an input chip for a removable entry, an assist
 * chip for an action. Material grows each one's touch target to 48 dp.
 */
export function ComposeChipPart(props: r<{ look: ChipLook }>) {
  const theme = useTheme();
  const { look } = props;
  const size = theme.size.icon.chip.glyph;
  const filterIcon = useModuleIcon(look.icon);
  const glyphs: Glyphs = {
    icon: useNativeSymbol(look.icon ?? "add", size, "primary").android,
    close: useNativeSymbol("close", size, "primary").android,
  };
  const shown: Glyphs = {
    icon: look.icon === undefined ? null : glyphs.icon,
    close: glyphs.close,
  };
  if (look.onRemove !== undefined)
    return <Entry look={look} glyphs={shown} theme={theme} />;
  if (look.selected !== undefined)
    return <Filter look={look} icon={filterIcon} theme={theme} />;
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
