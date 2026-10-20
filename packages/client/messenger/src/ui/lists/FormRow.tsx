import type { ComponentProps } from "react";
import { FormRow as NativeRow } from "../form/FormRow";
import { FormToggle } from "../form/FormToggle";
import type { RowContent, RowTrailing } from "./RowContent";
import { leadingView } from "./rowParts";

export type FormRowProps = RowContent & {
  /** Without it the row is information, or acts through its trailing button or switch. */
  onPress?: () => void;
  disabled?: boolean;
  /** Its action is running: a spinner at its end. */
  busy?: boolean;
  /** By default a screen reader reads the title, the subtitle and the value. */
  accessibilityLabel?: string;
};

type NativeRowProps = ComponentProps<typeof NativeRow>;

/** Today's form row's props for a trailing slot (a switch row is drawn apart). */
function trailingOf(
  trailing: r<RowTrailing> | undefined,
): Partial<NativeRowProps> {
  switch (trailing?.kind) {
    case undefined:
    case "switch":
      return {};
    case "value":
      return { value: trailing.value };
    case "badge":
      return { value: String(trailing.count) };
    case "chevron":
      return { chevron: true };
    case "button":
      return {
        button: {
          label: trailing.label,
          onPress: trailing.onPress,
          destructive: trailing.tone === "destructive",
          disabled: trailing.disabled === true || trailing.busy === true,
          ...(trailing.accessibilityLabel === undefined
            ? {}
            : { accessibilityLabel: trailing.accessibilityLabel }),
        },
      };
  }
}

/** The props a row passes on unchanged when it sets them. */
function passed(props: r<FormRowProps>): Partial<NativeRowProps> {
  return {
    ...(props.subtitle === undefined ? {} : { subtitle: props.subtitle }),
    ...(props.selection === undefined
      ? {}
      : { selected: props.selection.selected }),
    ...(props.tone === undefined ? {} : { tone: props.tone }),
    ...(props.onPress === undefined ? {} : { onPress: props.onPress }),
    ...(props.disabled === undefined ? {} : { disabled: props.disabled }),
    ...(props.busy === undefined ? {} : { busy: props.busy }),
    ...(props.accessibilityLabel === undefined
      ? {}
      : { accessibilityLabel: props.accessibilityLabel }),
  };
}

/**
 * A row of a short native group or a settings page. Stub: today's form row
 * and form toggle, which host the leading view; UL-12 draws each slot
 * natively and the selection per §0 R-5.
 */
export function FormRow(props: r<FormRowProps>) {
  const { trailing } = props;
  if (trailing?.kind === "switch")
    return (
      <FormToggle
        label={props.title}
        {...(props.subtitle === undefined ? {} : { subtitle: props.subtitle })}
        value={trailing.value}
        onValueChange={trailing.onChange}
        disabled={trailing.disabled === true || props.disabled === true}
      />
    );
  return (
    <NativeRow
      title={props.title}
      {...(props.leading === undefined
        ? {}
        : { leading: leadingView(props.leading) })}
      {...trailingOf(trailing)}
      {...passed(props)}
    />
  );
}
