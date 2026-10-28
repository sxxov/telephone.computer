import { labelWraps } from "../../controls/look";
import type { TypeStyleName } from "../../theme/typeStyles";
import type { Theme } from "../../theme/theme";

/** A tile's label wraps to at most this many lines (a single word keeps one). */
const MOST_LINES = 2;

/**
 * Where a label of several words breaks when it needs two lines: the break
 * that leaves the two lines most even, as iOS sets "Open / in app" (the
 * system's own text balances a short centred label), not the greedy "Open in /
 * app" Compose sets, which leaves a lone word under a long line. The first of
 * two equally even breaks wins.
 */
function balancedLabel(label: string): string {
  const words = label.trim().split(/\s+/);
  if (words.length < 2) return label;
  let best = 1;
  let gap = Infinity;
  for (let at = 1; at < words.length; at += 1) {
    const first = words.slice(0, at).join(" ").length;
    const second = words.slice(at).join(" ").length;
    if (Math.abs(first - second) < gap) {
      gap = Math.abs(first - second);
      best = at;
    }
  }
  return `${words.slice(0, best).join(" ")}\n${words.slice(best).join(" ")}`;
}

/** What the tiles of a row draw for their labels: how many lines every label reserves, and each label as broken. */
export type TileLabels = { lines: number; labels: readonly string[] };

/**
 * The labels of a row of tiles, set together (UL-64 closing check, T10): a tile
 * whose label wraps at the largest text made its row ragged on Android, because a
 * Compose button is as tall as its own content. Every tile in the row reserves
 * the lines the longest label needs (`minLines`), content from the top as on iOS,
 * and a label that does wrap is broken evenly. Whether a label wraps is
 * estimated from its letters (`labelWraps`) in the room one tile gives it.
 */
export function tileLabels(
  theme: r<Theme>,
  looks: readonly r<{ label: string }>[],
  fontScale: number,
  tileRoom: number,
): TileLabels {
  const style: TypeStyleName = "supporting";
  const metrics = theme.textStyle[style].rn;
  const wraps = looks.map(
    (look) =>
      look.label.trim().includes(" ") &&
      labelWraps(look.label, metrics, fontScale, tileRoom),
  );
  const lines = wraps.some(Boolean) ? MOST_LINES : 1;
  return {
    lines,
    labels: looks.map((look, index) =>
      wraps[index] === true ? balancedLabel(look.label) : look.label,
    ),
  };
}
