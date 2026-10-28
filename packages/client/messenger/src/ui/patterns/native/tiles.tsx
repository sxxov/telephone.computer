import {
  Column,
  FilledTonalButton,
  Icon as ComposeIcon,
  Row,
  Shape,
  Spacer,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  semantics,
  size,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  Button as SwiftButton,
  HStack,
  Image,
  Text as SwiftText,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  buttonStyle,
  disabled as disabledModifier,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { useWindowDimensions, type ColorValue } from "react-native";
import { NativeHost } from "../../primitives/NativeHost";
import {
  iosInk,
  materialColors,
  useDisabledFills,
  useRaisedFill,
  type ControlLook,
} from "../../controls/look";
import { ICONS, type IconName } from "../../icons";
import { useGlyphBox } from "../../primitives/iconSize";
import { screenMargin } from "../../theme/layout";
import { tileLabels } from "./tileLabel";
import { standaloneFont, useNativeSymbol } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";

/** One tile, resolved once by the facade: the control's look and its glyph. */
export type TileLook = ControlLook & { key: string; icon: IconName };

/**
 * The label's style: `supporting`, the normal size of a short label under a
 * glyph (Subheadline 15 on iOS, bodyMedium 14 on Android), never a 12 sp
 * semibold caption (R3-37).
 */
const LABEL = "supporting";

/**
 * A label of several words wraps to a second line at the large text sizes
 * instead of being cut (AD0-105, ui.md 6.11); a single word keeps one line and
 * shrinks a little before it would break mid-word.
 */
const LABEL_LINES = 2;
const LABEL_MIN_SCALE = 0.75;

/** The lines a label may take: two for words, one for a single word, which never breaks inside. */
function labelLines(label: string): number {
  return label.trim().includes(" ") ? LABEL_LINES : 1;
}

/** The tile's capsule: the card's corners, as wide and tall as the row gives it. */
function tileShape(theme: r<Theme>) {
  return shapes.roundedRectangle({ cornerRadius: theme.radius.card });
}

/**
 * iOS: one flat tile, the glyph at the icon button role over its label, as
 * wide as its share of the row. Its fill is the surface's raised tone, the
 * grouped rows' own (white in light, the dark raised step in dark: a tappable
 * control is lighter than its page in both looks, T14), with no glass, rim or shadow under
 * it (AD1-1); a disabled tile takes the disabled fill over the surface's own
 * colour, quieter than every enabled tile (AD1-3).
 */
function IosTile(props: r<{ look: TileLook }>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  const raised = useRaisedFill(theme);
  const fills = useDisabledFills(theme);
  const { look } = props;
  const ink = foregroundStyle(iosInk(theme, look));
  const shape = tileShape(theme);
  // Each background goes behind the one before it, so the disabled fills are drawn reversed.
  const fill = look.disabled
    ? [...fills]
        .reverse()
        .map((colour: r<ColorValue>) => background(colour, shape))
    : [background(raised, shape)];
  return (
    <SwiftButton
      onPress={look.onPress}
      {...(look.tone === "destructive" ? { role: "destructive" as const } : {})}
      modifiers={[
        buttonStyle("plain"),
        disabledModifier(look.disabled),
        accessibilityLabel(look.accessibilityLabel),
      ]}
    >
      {/* Every glyph centred in one fixed box, so the labels hang from one line (AD0-94); a tile as tall as its row. */}
      <VStack
        spacing={theme.spacing[1]}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "top" }),
          // A side inset as well as the vertical one, so the words never touch the tile's edge at the largest text.
          padding({ horizontal: theme.spacing[2], vertical: theme.spacing[2] }),
          ...fill,
        ]}
      >
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[
            standaloneFont(glyph),
            ink,
            frame({ width: glyph, height: glyph }),
          ]}
        />
        <SwiftText
          modifiers={[
            font(nativeFont(LABEL, "ios")),
            ink,
            lineLimit(labelLines(look.label)),
            minimumScaleFactor(LABEL_MIN_SCALE),
            multilineTextAlignment("center"),
          ]}
        >
          {look.label}
        </SwiftText>
      </VStack>
    </SwiftButton>
  );
}

/**
 * iOS: the tiles as flat raised tiles in one host, in equal shares of the
 * content's width: the same look as Android's tonal tiles (AD1-1).
 */
export function IosTiles(props: r<{ looks: readonly TileLook[] }>) {
  return (
    <NativeHost matchContents={{ vertical: true }}>
      <IosTileRow looks={props.looks} />
    </NativeHost>
  );
}

/**
 * iOS: the tiles' row as SwiftUI content, for a host (`IosTiles`) or a native
 * form's own row (`FormScreen profile`), so no host sits inside a hosted view.
 * Each tile keeps its own plain button style, so a form row presses only the
 * tile under the finger.
 */
export function IosTileRow(props: r<{ looks: readonly TileLook[] }>) {
  const theme = useTheme();
  return (
    // As tall as its tallest tile, which every tile then fills.
    <HStack
      spacing={theme.layout.item}
      modifiers={[fixedSize({ horizontal: false, vertical: true })]}
    >
      {props.looks.map((look: r<TileLook>) => (
        <IosTile key={look.key} look={look} />
      ))}
    </HStack>
  );
}

/**
 * Android: one tonal tile, the glyph (the icon button role) over its label. Its
 * label reserves the row's lines (`tileLabels`), so every tile in the row is as
 * tall as the one whose words wrap.
 */
function AndroidTile(
  props: r<{ look: TileLook; label: string; lines: number }>,
) {
  const theme = useTheme();
  const { look } = props;
  const symbol = useNativeSymbol(look.icon, "iconButton", "primary");
  const side = theme.spacing[2];
  const raised = useRaisedFill(theme);
  return (
    <FilledTonalButton
      onClick={look.onPress}
      enabled={!look.disabled}
      colors={{
        ...materialColors(theme, look, raised),
        // The one disabled look of every control (AD1-3): the pale fill with the disabled label, not Material's darker tonal grey.
        disabledContainerColor: theme.color.state.disabledFill,
        disabledContentColor: theme.color.text.disabled,
      }}
      shape={Shape.RoundedCorner({
        cornerRadii: {
          topStart: theme.radius.card,
          topEnd: theme.radius.card,
          bottomStart: theme.radius.card,
          bottomEnd: theme.radius.card,
        },
      })}
      contentPadding={{ start: side, end: side, top: side, bottom: side }}
      modifiers={[
        weight(1),
        semantics({ contentDescription: look.accessibilityLabel }),
      ]}
    >
      <Column
        horizontalAlignment="center"
        verticalArrangement={{ spacedBy: theme.spacing[1] }}
      >
        {symbol.android === null ? (
          // The glyph is drawn a moment after the tile: its room is kept, so the tile never grows when it arrives (T13).
          <Spacer modifiers={[size(symbol.size, symbol.size)]} />
        ) : (
          <ComposeIcon source={symbol.android} size={symbol.size} />
        )}
        <ComposeText
          maxLines={LABEL_LINES}
          minLines={props.lines}
          overflow="ellipsis"
          style={{ ...nativeFont(LABEL, "android"), textAlign: "center" }}
        >
          {props.label}
        </ComposeText>
      </Column>
    </FilledTonalButton>
  );
}

/** Android: the tiles as M3's tonal buttons with the card's corners, in equal shares of one row. */
export function AndroidTiles(props: r<{ looks: readonly TileLook[] }>) {
  const theme = useTheme();
  return (
    <NativeHost matchContents={{ vertical: true }} minHeight={theme.size.hit}>
      <AndroidTileRow looks={props.looks} />
    </NativeHost>
  );
}

/** Android: the tiles' row as Compose content, for a host (`AndroidTiles`) or a native form's own item. */
export function AndroidTileRow(props: r<{ looks: readonly TileLook[] }>) {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  // The room one tile gives its words: its share of the content's width, less the tile's own side padding.
  const count = Math.max(props.looks.length, 1);
  const content =
    width - 2 * screenMargin(theme.layout.screenMargins, width).list;
  const room =
    (content - (count - 1) * theme.layout.item) / count - 2 * theme.spacing[2];
  const words = tileLabels(theme, props.looks, fontScale, room);
  return (
    <Row
      horizontalArrangement={{ spacedBy: theme.layout.item }}
      modifiers={[fillMaxWidth()]}
    >
      {props.looks.map((look: r<TileLook>, index: number) => (
        <AndroidTile
          key={look.key}
          look={look}
          label={words.labels[index] ?? look.label}
          lines={words.lines}
        />
      ))}
    </Row>
  );
}
