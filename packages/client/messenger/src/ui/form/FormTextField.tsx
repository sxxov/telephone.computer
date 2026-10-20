import { TextField } from "../fields/TextField";

export type FormTextFieldProps = {
  /** The visible label, which names the field for a screen reader. */
  label: string;
  placeholder?: string;
  /** The text the field shows: the person's own typing, which `onChange` reports, or a value the app writes. */
  value: string;
  onChange: (text: string) => void;
  /** Sets the keyboard, the capitals and the autofill hint. */
  kind: "name" | "phone";
  maxLength?: number;
  /** The return key finishes the field; without it the key only closes the keyboard. */
  onSubmit?: () => void;
  /** A line under the field: what went wrong with it, when `error` is set. */
  supporting?: string;
  /** The field is in error, and `supporting` says why. */
  error?: boolean;
  disabled?: boolean;
};

/**
 * A text field row of a native form.
 *
 * @deprecated The kit's `TextField` (`src/ui/fields`), whose `error` is the
 * words; this alias draws it until About You and Space Details move to it
 * (UL-24, UL-25).
 */
export function FormTextField(props: r<FormTextFieldProps>) {
  const { error, supporting, ...field } = props;
  return (
    <TextField
      {...field}
      {...(error === true
        ? { error: supporting ?? "" }
        : supporting === undefined
          ? {}
          : { supporting })}
    />
  );
}
