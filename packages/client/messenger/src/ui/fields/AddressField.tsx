import { FIELD_WORDS } from "./copy";
import { AddressEntries, type AddressEntry } from "./AddressEntry";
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
 * A field that adds addresses to the list under it, each one removable, all
 * in one native form group (R3-53): on iOS the field's glass capsule and, under
 * it, the addresses as one raised card with their words on the capsule's text
 * inset (K-3); on Android the outlined field and the addresses' list items in
 * the same segment. The add action is the field's trailing glyph,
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
      <AddressEntries entries={props.entries} onRemove={props.onRemove} />
    </>
  );
}
