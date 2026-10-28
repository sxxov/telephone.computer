import { View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { useGlyphBox, useGlyphGrowth } from "../primitives/iconSize";
import { CHECKBOX } from "../theme/rows";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

export type SelectionMarkProps = {
  /** `single`: one of several (a radio); `multi`: any number (a round check on iOS, a checkbox on Android). */
  kind: "single" | "multi";
  selected: boolean;
  disabled?: boolean;
  /** A chosen mark in the accent, where the mark alone tells the chosen one (a choice card), not the label colour a row's mark takes. */
  accent?: boolean;
};

/**
 * The symbol of a choice per §0 R-5: a radio for a single choice on both
 * platforms; for a multiple one, iOS's round check (an empty circle, then a
 * filled check circle, as Mail and Photos draw it) and Material's checkbox.
 */
export function markSymbol(
  theme: r<Theme>,
  kind: "single" | "multi",
  selected: boolean,
): IconName {
  if (kind === "single") return selected ? "radioOn" : "radioOff";
  if (theme.platform === "ios") return selected ? "checkCircle" : "radioOff";
  return selected ? "checkboxOn" : "checkboxOff";
}

/**
 * Android's ticked checkbox as Compose draws it (filled, the check in the
 * colour on it), where the symbol font has only the outlined box: so a
 * virtualised row's mark and a native form row's control look the same.
 */
function TickedBox(props: r<{ theme: Theme; disabled: boolean }>) {
  const { theme } = props;
  const box = useGlyphBox("row");
  const grown = useGlyphGrowth("row");
  return (
    <View
      {...HIDDEN}
      style={{
        width: box,
        height: box,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: CHECKBOX.box * grown,
          height: CHECKBOX.box * grown,
          borderRadius: CHECKBOX.corner * grown,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: props.disabled
            ? theme.color.text.disabled
            : theme.color.accent.fill,
        }}
      >
        <Icon
          name="check"
          size={{ fits: CHECKBOX.box * grown }}
          tone="onAccent"
        />
      </View>
    </View>
  );
}

/**
 * A choice's mark, drawn per §0 R-5. The kit places it (a row's `selection`):
 * it leads the row on both platforms, a radio or a multiple choice alike
 * (§0 R-12, `19515505`). A chosen mark is in the label
 * colour; an empty one is quiet, and a disabled one quieter. It is decoration:
 * the row says what it is and whether it is chosen. A native form row draws
 * the platform's own control instead (`FormRow`).
 */
export function SelectionMark(props: r<SelectionMarkProps>) {
  const theme = useTheme();
  if (theme.platform === "android" && props.kind === "multi" && props.selected)
    return <TickedBox theme={theme} disabled={props.disabled === true} />;
  const quiet = theme.platform === "ios" ? "tertiary" : "secondary";
  const chosen = props.accent === true ? "accent" : "default";
  const tone =
    props.disabled === true ? "tertiary" : props.selected ? chosen : quiet;
  return (
    <Icon
      name={markSymbol(theme, props.kind, props.selected)}
      size="row"
      tone={tone}
    />
  );
}
