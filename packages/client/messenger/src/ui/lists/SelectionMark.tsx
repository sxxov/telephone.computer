import type { IconName } from "../icons";
import { Icon } from "../primitives/Icon";
import { useTheme } from "../theme/useTheme";

export type SelectionMarkProps = {
  /** `single`: one of several (a radio); `multi`: any number (a round check on iOS, a checkbox on Android). */
  kind: "single" | "multi";
  selected: boolean;
  disabled?: boolean;
};

/** A choice's mark, drawn per §0 R-5. Stub: the mark's symbols; UL-12 draws the native controls. */
export function SelectionMark(props: r<SelectionMarkProps>) {
  const theme = useTheme();
  const name: IconName =
    props.kind === "single"
      ? props.selected
        ? "radioOn"
        : "radioOff"
      : theme.platform === "ios"
        ? props.selected
          ? "checkCircle"
          : "radioOff"
        : props.selected
          ? "checkboxOn"
          : "checkboxOff";
  return (
    <Icon
      name={name}
      size="row"
      tone={props.disabled === true ? "tertiary" : "default"}
    />
  );
}
