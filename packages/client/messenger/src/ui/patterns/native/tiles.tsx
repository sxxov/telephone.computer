import {
  Column,
  FilledTonalButton,
  Icon as ComposeIcon,
  Row,
  Shape,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  semantics,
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
  buttonBorderShape,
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
} from "@expo/ui/swift-ui/modifiers";
import { NativeHost } from "../../primitives/NativeHost";
import {
  iosInk,
  materialColors,
  useQuietFill,
  type ControlLook,
} from "../../controls/look";
import { ICONS, type IconName } from "../../icons";
import { useGlyphBox } from "../../primitives/iconSize";
import { useNativeSymbol } from "../../symbols";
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

/** iOS: one glass tile, the glyph at the icon button role over its label, as wide as its share of the row. */
function IosTile(props: r<{ look: TileLook }>) {
  const theme = useTheme();
  const glyph = useGlyphBox("iconButton");
  const { look } = props;
  const ink = foregroundStyle(iosInk(theme, look));
  return (
    <SwiftButton
      onPress={look.onPress}
      {...(look.tone === "destructive" ? { role: "destructive" as const } : {})}
      modifiers={[
        buttonStyle("glass"),
        buttonBorderShape("roundedRectangle", theme.radius.card),
        disabledModifier(look.disabled),
        accessibilityLabel(look.accessibilityLabel),
      ]}
    >
      {/* Every glyph centred in one fixed box, so the labels hang from one line (AD0-94); a tile as tall as its row. */}
      <VStack
        spacing={theme.spacing[1]}
        modifiers={[
          frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "top" }),
          padding({ vertical: theme.spacing[2] }),
        ]}
      >
        <Image
          systemName={ICONS[look.icon].ios}
          modifiers={[
            font({ size: glyph }),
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
 * iOS: the tiles as Liquid Glass buttons (§0 R-3) in one host and one glass
 * container, so neighbouring glass is drawn together, in equal shares of the
 * content's width.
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
 * Each tile keeps its explicit glass style, so a form row presses only the
 * tile under the finger.
 */
export function IosTileRow(props: r<{ looks: readonly TileLook[] }>) {
  const theme = useTheme();
  return (
    <GlassEffectContainer spacing={theme.spacing[1]}>
      {/* As tall as its tallest tile, which every tile then fills. */}
      <HStack
        spacing={theme.layout.item}
        modifiers={[fixedSize({ horizontal: false, vertical: true })]}
      >
        {props.looks.map((look: r<TileLook>) => (
          <IosTile key={look.key} look={look} />
        ))}
      </HStack>
    </GlassEffectContainer>
  );
}

/** Android: one tonal tile, the glyph (the icon button role) over its label. */
function AndroidTile(props: r<{ look: TileLook }>) {
  const theme = useTheme();
  const { look } = props;
  const symbol = useNativeSymbol(look.icon, "iconButton", "primary");
  const side = theme.spacing[2];
  const quiet = useQuietFill(theme);
  return (
    <FilledTonalButton
      onClick={look.onPress}
      enabled={!look.disabled}
      colors={materialColors(theme, look, quiet)}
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
        {symbol.android === null ? null : (
          <ComposeIcon source={symbol.android} size={symbol.size} />
        )}
        <ComposeText
          maxLines={LABEL_LINES}
          overflow="ellipsis"
          style={{ ...nativeFont(LABEL, "android"), textAlign: "center" }}
        >
          {look.label}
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
  return (
    <Row
      horizontalArrangement={{ spacedBy: theme.layout.item }}
      modifiers={[fillMaxWidth()]}
    >
      {props.looks.map((look: r<TileLook>) => (
        <AndroidTile key={look.key} look={look} />
      ))}
    </Row>
  );
}
