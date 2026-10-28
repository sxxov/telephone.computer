import { View, useWindowDimensions } from "react-native";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { Icon } from "../../primitives/Icon";
import { useGlyphBox } from "../../primitives/iconSize";
import { rowMetrics } from "../../theme/rows";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import { FormCustom } from "./FormCustom";

/** What a native row will have once it is read, as far as its size goes (OWN-6): the placeholder is drawn from it. */
type RowEnd = "value" | "button" | "chevron";

export type NativeSkeletonShape = {
  /** What leads the rows: a person's or a chat's avatar (a circle), or a setting's tile or a network's logo (a circle on Android; on iOS a rounded square of the symbol's own box, as the real row leads with a bare glyph). */
  leading?: "avatar" | "tile";
  /** A second line under the title: a device's last activity, a Space's role. */
  subtitle?: boolean;
  /**
   * What ends the rows: a value ("Linked"), a button (Revoke), or the disclosure chevron, which is chrome and is drawn as
   * it will be. One kind for every row, or one per row in turn (`null` for a row known to have none: "This phone").
   */
  trailing?: RowEnd | readonly (RowEnd | null)[];
  /** How many rows stand for the read's first page (the section shows these until it knows). Defaults to 2. */
  rows?: number;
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
};

/** The trailing end of a row: a line for a value, a small button's pill, or the chevron as it is drawn. */
function Trailing(props: r<{ kind: RowEnd }>) {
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
    return (
      <Skeleton.Block
        width={theme.size.control.skeleton.button}
        height={theme.size.control.button.small}
        corner="card"
      />
    );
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
function Leading(props: r<{ kind: "avatar" | "tile" }>) {
  const theme = useTheme();
  const glyph = useGlyphBox("row");
  const lead = theme.size.avatar.list;
  if (props.kind === "avatar") return <Skeleton.Circle size={lead} />;
  if (theme.platform === "android")
    return <Skeleton.Circle size={theme.size.tile.row} />;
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
          <Trailing kind={props.under} />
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
    // Where an iOS separator starts: under the text, as a real row's does.
    separator: ios && shape.leading !== undefined ? lead + gap : undefined,
  };
}

/**
 * The placeholder of one `NativeRow` of a native group (OWN-6, T13): the row's
 * own parts at its own sizes in a hosted view, so the row that replaces it is
 * the same height and nothing under it moves. The leading column is the one
 * the real row has (the list avatar's width on iOS, Material's 40 dp circle on
 * Android), the title and the subtitle are lines of the row's own styles, and
 * the row keeps its least height (iOS 44 or 60, Android 56 or 72). Each row is
 * its own `Shimmer` region: the one clock sweeps them all in step, so the band
 * crosses the group as one.
 */
export function NativeSkeletonRow(props: r<SkeletonRowProps>) {
  const theme = useTheme();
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
    <FormCustom
      {...(row.separator === undefined ? {} : { separatorFrom: row.separator })}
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
          {row.end === null || row.under ? null : <Trailing kind={row.end} />}
        </View>
      </Shimmer>
    </FormCustom>
  );
}
