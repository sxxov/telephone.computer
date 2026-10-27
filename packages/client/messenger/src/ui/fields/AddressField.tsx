import { FIELD_WORDS } from "./copy";
import { AddressEntryRow, type AddressEntry } from "./AddressEntry";
import { TextField } from "./TextField";

export type AddressFieldProps = {
  label: string;
  /** The address being typed. */
  value: string;
  onChange: (value: string) => void;
  kind: "email" | "phone";
  /** What the add action says: "Add". */
  addLabel: string;
  onAdd: () => void;
  /** The addresses added so far, joined to the field (R3-53). */
  entries: readonly AddressEntry[];
  onRemove: (key: string) => void;
  placeholder?: string;
  supporting?: string;
  error?: string;
  /** An add is being sent (where an address is acted on at once): the add action waits and takes no press. */
  busy?: boolean;
};

/**
 * A field that adds addresses to the list under it, each one removable: rows
 * of one native form group, so the field and its list are joined with no gap
 * (`fieldToList`, R3-53): on iOS the field's row and one row per address in
 * the same section; on Android the outlined field and the addresses' list
 * items in the same segment. The add action is the field's trailing glyph,
 * named by `addLabel`, and the keyboard's return adds too.
 */
export function AddressField(props: r<AddressFieldProps>) {
  return (
    <>
      <TextField
        label={props.label}
        kind={props.kind}
        value={props.value}
        onChange={props.onChange}
        trailingAction={{
          label: props.addLabel,
          accessibilityLabel: FIELD_WORDS.addAddress,
          icon: "add",
          onPress: props.onAdd,
          disabled: props.value.trim() === "" || props.busy === true,
          ...(props.busy === true ? { busy: true } : {}),
        }}
        {...(props.busy === true ? {} : { onSubmit: props.onAdd })}
        {...(props.placeholder === undefined
          ? {}
          : { placeholder: props.placeholder })}
        {...(props.supporting === undefined
          ? {}
          : { supporting: props.supporting })}
        {...(props.error === undefined ? {} : { error: props.error })}
      />
      {props.entries.map((entry: r<AddressEntry>) => (
        <AddressEntryRow
          key={entry.key}
          entry={entry}
          onRemove={props.onRemove}
        />
      ))}
    </>
  );
}
