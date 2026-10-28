import {
  Icon as ComposeIcon,
  Row,
  Shape,
  Spacer,
  Surface,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  defaultMinSize,
  padding,
  semantics,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ColorValue, ImageSourcePropType } from "react-native";
import { ChipView } from "../../../../modules/material-expressive";
import { NativeHost } from "../../primitives/NativeHost";
import type { Layout } from "../../primitives/placement";
import { androidColor } from "../../primitives/nativeModifiers";
import { useNativeSymbol } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { chipInk, countInk, removeLabel, type ChipLook } from "../chipLook";
import { useModuleIcon, useQuietFill } from "../look";

const NOTHING = () => undefined;

/**
 * A count still on its way (C146), until the native chip can draw its ink bar (Kotlin: listed under "Needs a build"): two
 * figure spaces, which are as wide as two digits and draw nothing, so the pill is its final width and the number replaces
 * them in place.
 */
const PENDING_COUNT = "\u2007\u2007";

/**
 * A filter: Material's filter chip from the app's module, in the full (pill)
 * shape with no outline (§0 R-7): the chosen one in the accent (C135), the
 * rest a quiet fill, the inset tone of the surface the pill sits on. A count
 * has a slot of its own after the label, in a quieter tone (AD0-38).
 */
function Filter(
  props: r<{ look: ChipLook; icon: string; theme: Theme; quiet: ColorValue }>,
) {
  const { look, theme } = props;
  return (
    <ChipView
      label={look.label}
      // Always a string: a count that goes away must set "" (none), not leave the prop out, which the view sets to null and the dev client reports as "Cannot set prop 'count'". A count not known yet is the pending mark the view draws as unseen ink.
      count={look.countPending === true ? PENDING_COUNT : (look.count ?? "")}
      icon={props.icon}
      selected={look.selected === true}
      description={look.accessibilityLabel}
      containerColor={props.quiet}
      contentColor={theme.color.text.primary}
      selectedContainerColor={theme.color.accent.fill}
      selectedContentColor={theme.color.text.onAccent}
      countColor={countInk(theme, look)}
      onChipPress={look.onPress ?? NOTHING}
    />
  );
}

/**
 * An entry (AD0-6, AD0-24, AD0-111): a pill like every other chip, full
 * corners, the quiet fill and no outline, with its glyph and words and,
 * inside it at the end, the one remove mark (AD0-101), 1em of the words. The pill presses the
 * entry, or removes it when it has no press of its own; the mark removes it.
 */
function Entry(
  props: r<{
    look: ChipLook;
    icon: ImageSourcePropType | null;
    close: ImageSourcePropType | null;
    size: number;
    quiet: ColorValue;
  }>,
) {
  const theme = useTheme();
  const { look } = props;
  const onRemove = look.onRemove ?? NOTHING;
  const ink = chipInk(theme, look);
  const side = theme.spacing[3];
  return (
    <Surface
      shape={Shape.Pill({})}
      color={props.quiet}
      contentColor={ink}
      onClick={look.onPress ?? onRemove}
      modifiers={[semantics({ contentDescription: look.accessibilityLabel })]}
    >
      <Row
        verticalAlignment="center"
        modifiers={[
          defaultMinSize({ minHeight: theme.size.control.chip }),
          padding(side, 0, theme.spacing[2], 0),
        ]}
      >
        {props.icon === null ? null : (
          <>
            <ComposeIcon
              // Compose reads the drawn symbol and never writes it; `r<>` only marks it readonly here.
              source={props.icon as ImageSourcePropType}
              size={props.size}
            />
            {/* The drawn glyph keeps room inside its box: 4 dp more is the 8 dp a button leaves (AD0-19). */}
            <Spacer modifiers={[width(theme.spacing[1])]} />
          </>
        )}
        <ComposeText
          maxLines={1}
          overflow="ellipsis"
          color={androidColor(ink)}
          style={nativeFont("smallButton", "android")}
        >
          {look.label}
        </ComposeText>
        {props.close === null ? null : (
          // A mark the chip's height, not an icon button, which would grow the chip to its 48 dp target.
          <>
            <Spacer modifiers={[width(theme.spacing[2])]} />
            <ComposeIcon
              // Compose reads the drawn symbol and never writes it; `r<>` only marks it readonly here.
              source={props.close as ImageSourcePropType}
              size={props.size}
              modifiers={[
                clickable(onRemove),
                semantics({ contentDescription: removeLabel(look) }),
              ]}
            />
          </>
        )}
      </Row>
    </Surface>
  );
}

/**
 * The Compose part of a pill that takes a press, for a host of its own
 * (`AndroidChip`) or the chip bar's one row: a pill-shaped filter chip for a
 * filter (the app's module), or an entry pill with its remove mark. Every
 * chip is a full pill in the quiet fill with no outline (AD0-6).
 */
export function ComposeChipPart(props: r<{ look: ChipLook }>) {
  const theme = useTheme();
  const { look } = props;
  const quiet = useQuietFill(theme);
  const filterIcon = useModuleIcon(look.icon, "smallButton");
  const close = useNativeSymbol("remove", "smallButton", "secondary");
  const icon = useNativeSymbol(look.icon ?? "add", "smallButton", "primary");
  if (look.onRemove !== undefined)
    return (
      <Entry
        look={look}
        icon={look.icon === undefined ? null : icon.android}
        close={close.android}
        size={close.size}
        quiet={quiet}
      />
    );
  return <Filter look={look} icon={filterIcon} theme={theme} quiet={quiet} />;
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
