import { View, useWindowDimensions, type ColorValue } from "react-native";
import { Shimmer } from "./Shimmer";
import { Skeleton } from "./Skeleton";
import { useGlyphBox, useGlyphGrowth } from "../primitives/iconSize";
import { grow } from "../theme/glyph";
import { CHECKBOX } from "../theme/rows";
import type { Theme } from "../theme/theme";
import type { TypeStyleName } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";

/**
 * How wide a letter or digit of a value runs, as a share of its font size: the width a pending value's bar takes
 * per character it will have (the system fonts' digits are about 0.56 em).
 */
const CHAR_EM = 0.56;

/** The share of the window a pending subtitle's bar takes: the length of a short phrase ("Linked 3 days ago"), the row's own width never. */
const SUBTITLE_SHARE = 0.4;

/**
 * The width of a pending value of `chars` characters in a type style, at the
 * text size now on the device (it grows as the words it stands for would).
 */
function valueWidth(
  theme: r<Theme>,
  style: TypeStyleName,
  chars: number,
  fontScale: number,
): number {
  const { fontSize, maxFontSizeMultiplier } = theme.textStyle[style].rn;
  return (
    chars * CHAR_EM * grow(theme, fontSize, maxFontSizeMultiplier, fontScale)
  );
}

/**
 * A native row's late subtitle (C146): the ink of one line of the subtitle's
 * own style, at that line's final height (the system font's on iOS), under its
 * own shimmer, so the row is as tall as it will be and only the words that
 * are not here yet are drawn as waiting. Hosted by the native row in the
 * subtitle's slot.
 */
function PendingSubtitle() {
  const { width } = useWindowDimensions();
  return (
    <Shimmer>
      <Skeleton.Line
        textStyle="supporting"
        width={width * SUBTITLE_SHARE}
        native
      />
    </Shimmer>
  );
}

/**
 * A late value (C146): the ink of one line of the value's own style (a
 * native row's end value by default, or the `textStyle` of a pill's count),
 * `chars` characters wide ("12", "Linked"), at the line's final height, under
 * its own shimmer, in the value's slot.
 */
function PendingValue(
  props: r<{
    chars: number;
    textStyle?: TypeStyleName;
    /** The ink's colour over a fill of its own (the label slot of a primary button). */
    fill?: ColorValue;
  }>,
) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const style: TypeStyleName =
    props.textStyle ?? (theme.platform === "ios" ? "rowTitle" : "supporting");
  return (
    <Shimmer>
      <Skeleton.Line
        textStyle={style}
        width={valueWidth(theme, style, props.chars, fontScale)}
        native
        {...(props.fill === undefined ? {} : { fill: props.fill })}
      />
    </Shimmer>
  );
}

/**
 * The slot and the disc of the system's radio and check symbol at the row title's size, as multiples of that size:
 * measured on the symbol (`circle`, `checkmark.circle.fill`), whose box is 1.18 em wide and whose ring is 1.03 em.
 */
const SYMBOL_SLOT = 1.18;
const SYMBOL_DISC = 1.03;

/**
 * A choice's mark that has not been read (C146): a disc of ink at the mark's
 * own size, under its own shimmer, where the radio or check will be. iOS draws
 * the symbol's own box and ring at the row title's size; Android the 24 dp the
 * mark takes in its row with Material's 18 dp box centred in it (Compose draws
 * a mark with no touch target of its own).
 */
function PendingMark() {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const glyph = useGlyphBox("row");
  const grown = useGlyphGrowth("row");
  const { fontSize, maxFontSizeMultiplier } = theme.textStyle.rowTitle.rn;
  const em = grow(theme, fontSize, maxFontSizeMultiplier, fontScale);
  const ios = theme.platform === "ios";
  const slot = ios ? SYMBOL_SLOT * em : glyph;
  const disc = ios ? SYMBOL_DISC * em : CHECKBOX.box * grown;
  return (
    <Shimmer>
      <View
        style={{
          width: slot,
          height: slot,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Skeleton.Circle size={disc} />
      </View>
    </Shimmer>
  );
}

/**
 * The late parts of a native row, a pill and a button (C146), one namespace as `Skeleton` is: `Subtitle`, `Value` (an
 * end value or a count, by its characters) and `Mark` (a choice's radio or check), each ink at its slot's final size
 * under its own shimmer.
 */
export const Pending = {
  Subtitle: PendingSubtitle,
  Value: PendingValue,
  Mark: PendingMark,
} as const;
