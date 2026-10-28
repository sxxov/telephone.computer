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
  GlassEffectContainer,
  HStack,
  Image,
  Text as SwiftText,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  onGeometryChange,
  padding,
} from "@expo/ui/swift-ui/modifiers";
import { useRef } from "react";
import { useWindowDimensions } from "react-native";
import { NativeHost } from "../../primitives/NativeHost";
import { iosGlass } from "../../controls/native/iosGlass";
import {
  iosInk,
  materialColors,
  useRaisedFill,
  type ControlLook,
} from "../../controls/look";
import { ICONS, type IconName } from "../../icons";
import { useGlyphBox } from "../../primitives/iconSize";
import { useArrival, wordsFade } from "../../feedback/arrival";
import { screenMargin } from "../../theme/layout";
import { tileLabels } from "./tileLabel";
import { standaloneFont, useNativeSymbol } from "../../symbols";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";

/** One tile, resolved once by the facade: the control's look and its glyph. */
export type TileLook = ControlLook & {
  key: string;
  icon: IconName;
  /** The profile is still being read: the tile is drawn (its glass from the first frame) with its glyph and label unseen, under the skeleton's ink. */
  pending?: boolean;
};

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

/**
 * iOS: how far the tile's content (the glyph over its label) moves down from the middle of its layout boxes, as a share of
 * the label's em (C147-3 SLOTS-5 item 4, T4). Boxes are not ink: the label's box runs below its baseline by the font's
 * descent (about 0.21 em, and a short label like "Invite" has no letter that reaches it), while the symbol's ink fills its
 * frame or overhangs it; so the content looked 3.4 pt high at the larger text. Half the descent, less the symbol's
 * overhang, centres the ink of the tiles (measured on the Simulator at the default and the largest text).
 */
const INK_SHIFT = 0.125;

/** The lines a label may take: two for words, one for a single word, which never breaks inside. */
function labelLines(label: string): number {
  return label.trim().includes(" ") ? LABEL_LINES : 1;
}

/**
 * iOS: one glass tile (C147, §0 R-3), the glyph at the icon button role over
 * its label, as wide as its share of the row. Its material is the system's
 * plain Liquid Glass in the card's corners, drawn by the system with no rim or
 * shadow of the app's own, answering the touch while it can be pressed; a
 * disabled tile is the same glass at rest with its glyph and words dimmed.
 */
function IosTile(props: r<{ look: TileLook }>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  // The label's em at the text size now: the ink's shift follows it (`INK_SHIFT`).
  const shift = useGlyphBox(LABEL) * INK_SHIFT;
  const { look } = props;
  const ink = foregroundStyle(iosInk(theme, look));
  // While the tile's content is read the glass stands and the glyph and label are unseen under the ink; when it arrives
  // they fade in on the one 200 ms ramp, on the glyph and the label themselves (the leaves; a stack's own opacity cut them
  // in) so the glass stays whole. A tile whose actions never waited draws them plain.
  const arrival = useArrival(look.pending === true);
  const fade = wordsFade(arrival);
  const fill = iosGlass({
    outline: { roundedRectangle: theme.radius.card },
    interactive: !look.disabled,
  });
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
          // Centred in the tile, so the room above the glyph and below the label is one (a row's tallest tile sets the height, and a tile with less to say sat high: 7 pt above, 14 below).
          frame({
            maxWidth: Infinity,
            maxHeight: Infinity,
            alignment: "center",
          }),
          // A side inset as well as the vertical one, so the words never touch the tile's edge at the largest text. The vertical one is uneven by the ink's shift, the tile's height unchanged: the ink is centred, not the boxes.
          padding({
            top: theme.spacing[2] + shift,
            bottom: theme.spacing[2] - shift,
            horizontal: theme.spacing[2],
          }),
          ...fill,
        ]}
      >
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[
            standaloneFont(glyph),
            ink,
            frame({ width: glyph, height: glyph }),
            ...fade,
          ]}
        />
        <SwiftText
          modifiers={[
            font(nativeFont(LABEL, "ios")),
            ink,
            lineLimit(labelLines(look.label)),
            minimumScaleFactor(LABEL_MIN_SCALE),
            multilineTextAlignment("center"),
            ...fade,
          ]}
        >
          {look.label}
        </SwiftText>
      </VStack>
    </SwiftButton>
  );
}

/**
 * iOS: the tiles as glass tiles in one host, in equal shares of the
 * content's width (C147; Android's are M3's tonal tiles).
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
export function IosTileRow(
  props: r<{
    looks: readonly TileLook[];
    /** The row's drawn size, reported when it lays out: the skeleton that stands for it takes the real tiles' height (T13). */
    onFrame?: (box: r<{ width: number; height: number }>) => void;
  }>,
) {
  const theme = useTheme();
  // One modifier for the row's life: its listener only reports, so a render never makes the row report again.
  const measure = useRef(
    onGeometryChange((box: r<{ width: number; height: number }>) =>
      props.onFrame?.({ width: box.width, height: box.height }),
    ),
  );
  return (
    // The tiles are neighbours: one glass container for them. As tall as its tallest tile, which every tile then fills.
    <GlassEffectContainer spacing={theme.spacing[1]}>
      <HStack
        spacing={theme.layout.item}
        modifiers={[
          fixedSize({ horizontal: false, vertical: true }),
          ...(props.onFrame === undefined ? [] : [measure.current]),
        ]}
      >
        {props.looks.map((look: r<TileLook>) => (
          <IosTile key={look.key} look={look} />
        ))}
      </HStack>
    </GlassEffectContainer>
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
