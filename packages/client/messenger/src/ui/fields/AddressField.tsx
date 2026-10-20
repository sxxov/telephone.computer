import { Chip } from "../controls/Chip";
import { Stack } from "../primitives/Stack";
import { TextField } from "./TextField";

/** An address already added: its key and the words drawn for it. */
type AddressEntry = { key: string; label: string };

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
};

/**
 * A field that adds addresses to the list under it, each one removable.
 * Stub: a text field with its add action over removable chips; UL-13 joins
 * the field to a list of kit rows.
 */
export function AddressField(props: r<AddressFieldProps>) {
  return (
    <Stack>
      <TextField
        label={props.label}
        kind={props.kind}
        value={props.value}
        onChange={props.onChange}
        trailingAction={{ label: props.addLabel, onPress: props.onAdd }}
        onSubmit={props.onAdd}
        {...(props.placeholder === undefined
          ? {}
          : { placeholder: props.placeholder })}
        {...(props.supporting === undefined
          ? {}
          : { supporting: props.supporting })}
        {...(props.error === undefined ? {} : { error: props.error })}
      />
      <Stack direction="horizontal" gap="item" wrap>
        {props.entries.map((entry: r<AddressEntry>) => (
          <Chip
            key={entry.key}
            label={entry.label}
            onRemove={() => props.onRemove(entry.key)}
          />
        ))}
      </Stack>
    </Stack>
  );
}
