import { useEffect, useRef, useState } from "react";
import { TextField } from "../fields/TextField";

export type FormFieldProps = {
  /** The visible label, spoken as the field's name. */
  label: string;
  placeholder?: string;
  /** The text the field starts with; it keeps what is typed after that. */
  initial: string;
  onChange: (text: string) => void;
  /** The keyboard's action key: it adds or sends what was typed. */
  onSubmit?: (text: string) => void;
  /** An address gets the email keyboard and no capitals. */
  kind?: "name" | "email";
  maxLength?: number;
  disabled?: boolean;
  /** A new value starts the field again from `initial`: after an address was added, the field empties. */
  resetKey?: number;
};

/**
 * A text field row that keeps its own text, from `initial`.
 *
 * @deprecated The kit's `TextField` (`src/ui/fields`), controlled; this alias
 * draws it, holding the text, until Space Details moves to it (UL-25).
 */
export function FormField(props: r<FormFieldProps>) {
  const [text, setText] = useState(props.initial);
  const initial = useRef(props.initial);
  initial.current = props.initial;
  const reset = props.resetKey ?? 0;
  const shownReset = useRef(reset);
  useEffect(() => {
    if (shownReset.current === reset) return;
    shownReset.current = reset;
    setText(initial.current);
  }, [reset]);
  const { onSubmit } = props;
  return (
    <TextField
      label={props.label}
      kind={props.kind ?? "name"}
      value={text}
      onChange={(next: string) => {
        setText(next);
        props.onChange(next);
      }}
      {...(props.placeholder === undefined
        ? {}
        : { placeholder: props.placeholder })}
      {...(props.maxLength === undefined ? {} : { maxLength: props.maxLength })}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      {...(onSubmit === undefined ? {} : { onSubmit: () => onSubmit(text) })}
    />
  );
}
