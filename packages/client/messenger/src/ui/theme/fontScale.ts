/**
 * Android's non-linear font scaling. From Android 14 the system scales a text
 * size in sp along a curve (`FontScaleConverterFactory`), so large sizes grow
 * less than small ones; React Native's text follows it, since it converts sp
 * through `TypedValue.applyDimension`. A size that must come out at an exact dp
 * (a Material Symbol drawn as a glyph) is asked for in the sp that maps to it,
 * and a glyph that must follow the text beside it is the dp its sp comes out at.
 */

/** The sp sizes the system's tables are written for. */
const FROM_SP = [8, 10, 12, 14, 18, 20, 24, 30, 100] as const;

/** The dp each of `FROM_SP` comes out at, per font scale (Android 14's tables). */
const TABLES: readonly (readonly [number, readonly number[]])[] = [
  [1.15, [9.2, 11.5, 13.8, 16.4, 19.8, 21.8, 25.2, 30, 100]],
  [1.3, [10.4, 13, 15.6, 18.8, 21.6, 23.6, 26.4, 30, 100]],
  [1.5, [12, 15, 18, 22, 24, 26, 28, 30, 100]],
  [1.8, [14.4, 18, 21.6, 24.4, 27.6, 30.8, 32.8, 34.8, 100]],
  [2, [16, 20, 24, 26, 30, 34, 36, 38, 100]],
];

/** Below this scale the system scales linearly. */
const MIN_NON_LINEAR = 1.03;

function lerp(from: number, to: number, share: number): number {
  return from + (to - from) * share;
}

/** The dp column for a font scale: a table, or the blend of the two around it (the linear one below the first). */
function columnFor(scale: number): readonly number[] {
  const last = TABLES[TABLES.length - 1];
  if (last !== undefined && scale >= last[0]) {
    // Past the last table the system scales that table's curve linearly.
    return last[1].map((dp: number) => (dp * scale) / last[0]);
  }
  let lower: readonly [number, readonly number[]] = [1, FROM_SP];
  for (const table of TABLES) {
    if (scale <= table[0]) {
      const share = (scale - lower[0]) / (table[0] - lower[0]);
      return table[1].map((dp: number, index: number) =>
        lerp(lower[1][index] ?? dp, dp, share),
      );
    }
    lower = table;
  }
  return FROM_SP;
}

/**
 * The sp that the system draws at `dp` under `fontScale`: the inverse of its
 * curve, linear below 1.03 and outside the table (scaled from zero below its
 * first size, and with the last step's slope above its last).
 */
export function spForDp(dp: number, fontScale: number): number {
  if (fontScale < MIN_NON_LINEAR) return dp / Math.max(fontScale, 0.1);
  const column = columnFor(fontScale);
  const first = column[0] ?? FROM_SP[0];
  if (dp <= first) return (dp * FROM_SP[0]) / first;
  for (let index = 1; index < column.length; index += 1) {
    const high = column[index] ?? 0;
    const low = column[index - 1] ?? 0;
    if (dp <= high) {
      const share = (dp - low) / (high - low);
      return lerp(FROM_SP[index - 1] ?? 0, FROM_SP[index] ?? 0, share);
    }
  }
  return dp;
}

/**
 * The dp that the system draws `sp` at under `fontScale`: the curve itself,
 * and the inverse of `spForDp`. Text of a size, and so a glyph of the same
 * size beside it, is this many dp on screen.
 */
export function dpForSp(sp: number, fontScale: number): number {
  if (fontScale < MIN_NON_LINEAR) return sp * Math.max(fontScale, 0.1);
  const column = columnFor(fontScale);
  const first = column[0] ?? FROM_SP[0];
  if (sp <= FROM_SP[0]) return (sp * first) / FROM_SP[0];
  for (let index = 1; index < FROM_SP.length; index += 1) {
    const high = FROM_SP[index] ?? 0;
    const low = FROM_SP[index - 1] ?? 0;
    if (sp <= high) {
      const share = (sp - low) / (high - low);
      return lerp(column[index - 1] ?? 0, column[index] ?? 0, share);
    }
  }
  return sp;
}
