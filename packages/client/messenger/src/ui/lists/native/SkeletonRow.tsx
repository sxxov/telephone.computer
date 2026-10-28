import { Animated, View, useWindowDimensions } from "react-native";
import { glyphRoleOf, labelStyleOf } from "../../controls/look";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import type { IconName } from "../../icons";
import { Icon } from "../../primitives/Icon";
import { useGlyphBox } from "../../primitives/iconSize";
import { Text } from "../../primitives/Text";
import { rowMetrics } from "../../theme/rows";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import type { NativeRowProps } from "./contentRow";
import { tileLook } from "../../identity/tones";
import { useFormSurface } from "./level";

/** What a native row will have once it is read, as far as its size goes (OWN-6): the placeholder is drawn from it. */
type RowEnd = "value" | "button" | "chevron";

export type NativeSkeletonShape = {
  /**
   * What leads the rows: a person's or a chat's avatar (a circle), a setting's tile (on Android a circle; on iOS a rounded square
   * of the symbol's own 1 em box, as the real row leads with a bare glyph), or a network's logo (a circle on both).
   */
  leading?: "avatar" | "tile" | "logo";
  /** A second line under the title: a device's last activity, a Space's role. */
  subtitle?: boolean;
  /**
   * What ends the rows: a value ("Linked"), a button (Revoke), or the disclosure chevron, which is chrome and is drawn as
   * it will be. One kind for every row, or one per row in turn (`null` for a row known to have none: "This phone").
   */
  trailing?: RowEnd | readonly (RowEnd | null)[];
  /** What a `button` end says (its words and glyph), so the placeholder pill is that button's width. Defaults to a plain "Revoke". */
  button?: { label: string; icon?: IconName };
  /** How many rows stand for the read's first page (the section shows these until it knows). Defaults to 2. */
  rows?: number;
  /** A name for this group: the count of its rows is remembered under it, and the next first read draws that many placeholders (`rows` is the count before it has answered once). */
  remember?: string;
  /** What a screen reader says while the rows are read: "Loading devices". */
  label: string;
};

type SkeletonRowProps = {
  shape: NativeSkeletonShape;
  /** The row's place among the placeholders: the one of a per-row `trailing` it takes. */
  index: number;
  /** Which of the seeded widths this row's title takes, so the rows of a group do not all end in one place. */
  seed: 0 | 1 | 2;
  /** The first row names the region for a screen reader; the others are hidden. */
  named: boolean;
  /** The cover's opacity: 1 while the rows wait and hold, then fading to 0. */
  opacity: Animated.Value;
};

/**
 * The words a placeholder row carries under its cover: one no-break space, which is a line of text at the row's own
 * style (it gives the row its real height) and which no screen reader reads.
 */
const STAND_IN = "\u00A0";

const DEFAULT_BUTTON = "Revoke";

/**
 * A small button's pill, as wide as the button it stands for: its side padding, its glyph and gap, and its words, which
 * are laid out here (invisible) so the pill takes their width at the text size now.
 */
function ButtonPill(props: r<{ button: NativeSkeletonShape["button"] }>) {
  const theme = useTheme();
  const style = labelStyleOf("small", theme.platform);
  const glyph = useGlyphBox(glyphRoleOf("small", theme.platform));
  const label = props.button?.label ?? DEFAULT_BUTTON;
  const icon = props.button?.icon !== undefined;
  const height = theme.size.control.button.small;
  return (
    <View style={{ height, justifyContent: "center" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[1.5],
          // M3's small button pads its start 12 dp and its end 16 dp (`contentPaddingFor`); an iOS capsule pads both sides alike.
          paddingLeft: theme.spacing[3],
          paddingRight: theme.spacing[theme.platform === "android" ? 4 : 3],
          opacity: 0,
        }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {icon ? (
          // An SF Symbol of a button runs a little wider than its 1 em box (measured on the Revoke capsule: 6 pt with its gap to the label).
          <View
            style={{
              paddingRight: theme.platform === "ios" ? theme.spacing[1.5] : 0,
            }}
          >
            <View style={{ width: glyph }} />
          </View>
        ) : null}
        <Text textStyle={style} lines={1}>
          {label}
        </Text>
      </View>
      <View style={{ position: "absolute", left: 0, right: 0, top: 0 }}>
        <Skeleton.Block width="100%" height={height} corner="card" />
      </View>
    </View>
  );
}

/** The trailing end of a row: a line for a value, a small button's pill, or the chevron as it is drawn. */
function Trailing(props: r<{ kind: RowEnd; shape: r<NativeSkeletonShape> }>) {
  const theme = useTheme();
  if (props.kind === "chevron")
    return (
      <Icon
        name="forward"
        size={theme.platform === "ios" ? "caption" : "row"}
        tone={theme.platform === "ios" ? "tertiary" : "secondary"}
      />
    );
  if (props.kind === "button")
    return <ButtonPill button={props.shape.button} />;
  return (
    <Skeleton.Line
      textStyle="supporting"
      width={theme.size.control.skeleton.value}
      native
    />
  );
}

/** The row's trailing kind: the shape's, or the one this row takes of a list of them. */
function endOf(
  trailing: NativeSkeletonShape["trailing"],
  index: number,
): RowEnd | null {
  if (trailing === undefined) return null;
  if (typeof trailing === "string") return trailing;
  return trailing[index % trailing.length] ?? null;
}

/**
 * What leads a placeholder row: Android's 40 dp circle (the real container), an avatar's circle on iOS, and for a tile on
 * iOS a rounded square of the symbol's own box, since the real row leads there with a bare glyph with no container.
 */
function Leading(props: r<{ kind: "avatar" | "tile" | "logo" }>) {
  const theme = useTheme();
  // The real row's bare symbol is set at the row title's size: its box is 1 em of the title (17 pt), not the standalone row glyph's 22.
  const glyph = useGlyphBox("body");
  const lead = theme.size.avatar.list;
  if (props.kind === "avatar") return <Skeleton.Circle size={lead} />;
  // A network's logo is a circle of the tile's size on both platforms (the brand's own colours are under the cover).
  if (props.kind === "logo")
    return <Skeleton.Circle size={theme.size.tile.row} />;
  // Android's tile is a disc of its own tone under the cover: the cover's disc takes that tone, so nothing steps at the swap.
  if (theme.platform === "android")
    return (
      <Skeleton.Circle
        size={theme.size.tile.row}
        fill={tileLook(theme, "neutral", "row").fill}
      />
    );
  return (
    <Skeleton.Block width={glyph} height={glyph} radius={theme.spacing[1]} />
  );
}

/** The title's line and the subtitle's, and from large text the trailing control under them. */
function Words(
  props: r<{
    shape: NativeSkeletonShape;
    seed: 0 | 1 | 2;
    under: RowEnd | null;
  }>,
) {
  const theme = useTheme();
  const { shape, seed } = props;
  return (
    <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[0.5] }}>
      <Skeleton.Line textStyle="rowTitle" seed={seed} native />
      {shape.subtitle === true ? (
        <Skeleton.Line
          textStyle="supporting"
          seed={seed === 2 ? 0 : ((seed + 1) as 1 | 2)}
          native
        />
      ) : null}
      {props.under === null ? null : (
        <View
          style={{ alignItems: "flex-start", paddingTop: theme.spacing[1] }}
        >
          <Trailing kind={props.under} shape={shape} />
        </View>
      )}
    </View>
  );
}

function rowParts(
  theme: r<Theme>,
  shape: r<NativeSkeletonShape>,
  index: number,
  fontScale: number,
) {
  const ios = theme.platform === "ios";
  const end = endOf(shape.trailing, index);
  const lead = theme.size.avatar.list;
  const gap = ios ? theme.layout.rowLeadingGap : theme.spacing[4];
  return {
    ios,
    end,
    gap,
    lead,
    // From large text a value or a button goes under the words, as the real row does (`useTrailingUnder`).
    under:
      ios &&
      fontScale >= theme.layout.largeTextFrom &&
      (end === "button" || end === "value"),
  };
}

/**
 * The real row a placeholder stands in for (OWN-6, T13): a `NativeRow` of the shape's own parts, drawn by the platform
 * with its own title and subtitle lines, leading column, chevron or button, so the group has the height its real rows
 * will have, to the pixel, and the rows that replace these never change it. Its words are stand-ins under the cover
 * (`SkeletonRowCover`); a screen reader never reads it.
 */
export function placeholderRow(
  shape: r<NativeSkeletonShape>,
  index: number,
): NativeRowProps {
  const end = endOf(shape.trailing, index);
  return {
    title: STAND_IN,
    lines: 1,
    placeholder: true,
    ...(shape.subtitle === true ? { subtitle: STAND_IN } : {}),
    ...(shape.leading === "avatar"
      ? { leading: { kind: "avatar" as const, name: STAND_IN } }
      : shape.leading === "tile"
        ? { leading: { kind: "tile" as const, icon: "phone" as const } }
        : shape.leading === "logo"
          ? { leading: { kind: "logo" as const, network: "whatsapp" as const } }
          : {}),
    // A row that opens a page or is pressed has the press the real one has: SwiftUI sets a pressed row's button a hair taller than an information row.
    ...(end === "chevron"
      ? { trailing: { kind: "chevron" as const }, onPress: IGNORE }
      : {}),
    ...(end === "value"
      ? {
          trailing: { kind: "value" as const, value: STAND_IN },
          onPress: IGNORE,
        }
      : {}),
    ...(end === "button"
      ? {
          trailing: {
            kind: "button" as const,
            label: STAND_IN,
            onPress: IGNORE,
          },
        }
      : {}),
  };
}

/** A placeholder's press: it has none, it is under a cover. */
const IGNORE = () => undefined;

/**
 * The skeleton of one row, drawn over the row's own box (OWN-6, T13): the row's own parts at its own sizes in a hosted
 * view, on the group's raised fill so that it hides the row under it whole. It is laid over `placeholderRow`, and over
 * the real row that replaces that, and fades out (`opacity`) once the real row has drawn. Each row is its own
 * `Shimmer` region: the one clock sweeps them all in step, so the band crosses the group as one.
 */
export function SkeletonRowCover(props: r<SkeletonRowProps>) {
  const theme = useTheme();
  const { raised } = useFormSurface();
  const { fontScale } = useWindowDimensions();
  const { shape } = props;
  const row = rowParts(theme, shape, props.index, fontScale);
  const metrics = rowMetrics(
    theme,
    "setting",
    {
      lines: shape.subtitle === true ? 2 : 1,
      leading: shape.leading === "avatar" ? "avatar" : "tile",
    },
    0,
  );
  return (
    // One offscreen layer, composited at the fade's opacity: its fill and its bars drawn each at the opacity would blend over each other, and the page would show through the middle of the fade.
    <Animated.View
      needsOffscreenAlphaCompositing
      style={{
        flexGrow: 1,
        justifyContent: "center",
        backgroundColor: raised,
        opacity: props.opacity,
      }}
    >
      <Shimmer {...(props.named ? { label: shape.label } : {})}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: row.gap,
            minHeight: row.ios ? undefined : metrics.minHeight,
            // Material's list item pads its start and end by 16 dp; an iOS cell's inset is the host's.
            paddingHorizontal: row.ios ? 0 : theme.spacing[4],
          }}
        >
          {shape.leading === undefined ? null : (
            <View style={{ width: row.lead, alignItems: "center" }}>
              <Leading kind={shape.leading} />
            </View>
          )}
          <Words
            shape={shape}
            seed={props.seed}
            under={row.under ? row.end : null}
          />
          {row.end === null || row.under ? null : (
            <Trailing kind={row.end} shape={shape} />
          )}
        </View>
      </Shimmer>
    </Animated.View>
  );
}
