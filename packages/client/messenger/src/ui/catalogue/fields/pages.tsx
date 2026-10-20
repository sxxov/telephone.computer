import { useState } from "react";
import {
  AddressField,
  MessageInput,
  PhoneNumberField,
  SearchField,
  TextField,
  type AddressFieldProps,
  type MessageInputProps,
  type PhoneNumberFieldProps,
  type SearchFieldProps,
  type TextFieldProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

const FIELDS: readonly (Omit<TextFieldProps, "value" | "onChange"> & {
  name: string;
})[] = [
  { name: "Name", label: "Name", kind: "name", placeholder: "Your name" },
  {
    name: "Email, supporting",
    label: "Email",
    kind: "email",
    supporting: "We send the receipt here.",
  },
  {
    name: "Code, error",
    label: "Invitation code",
    kind: "code",
    error: "That code has expired.",
  },
  {
    name: "Prefix and an action",
    label: "Phone",
    kind: "phone",
    prefix: "+60",
    trailingAction: { label: "Add", onPress: NOTHING },
  },
  { name: "Disabled", label: "Name", kind: "name", disabled: true },
];

function Field(props: r<Omit<TextFieldProps, "value" | "onChange">>) {
  const [value, setValue] = useState("");
  return <TextField {...props} value={value} onChange={setValue} />;
}

export function TextFieldPage() {
  return (
    <Variants>
      {FIELDS.map(({ name, ...field }) => (
        <Variant key={name} name={name}>
          <Field {...field} />
        </Variant>
      ))}
    </Variants>
  );
}

export function MessageInputPage() {
  const [value, setValue] = useState("");
  const input: MessageInputProps = {
    value,
    onChange: setValue,
    placeholder: "Message",
  };
  return (
    <Variants>
      <Variant name="Growing, multi-line">
        <MessageInput {...input} />
      </Variant>
    </Variants>
  );
}

const PLACEMENTS: readonly SearchFieldProps["placement"][] = [
  "header",
  "inSheet",
  "inPicker",
];

export function SearchFieldPage() {
  const [query, setQuery] = useState("");
  return (
    <Variants>
      {PLACEMENTS.map((placement) => (
        <Variant key={placement} name={placement}>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="Search"
            placement={placement}
          />
        </Variant>
      ))}
    </Variants>
  );
}

const COUNTRIES: PhoneNumberFieldProps["countries"] = [
  { code: "MY", name: "Malaysia", dial: "+60" },
  { code: "SG", name: "Singapore", dial: "+65" },
];

export function PhoneNumberFieldPage() {
  const [phone, setPhone] = useState<PhoneNumberFieldProps["value"]>({
    country: "MY",
    number: "",
  });
  return (
    <Variants>
      <Variant name="Malaysia">
        <PhoneNumberField
          label="Phone number"
          value={phone}
          onChange={setPhone}
          countries={COUNTRIES}
        />
      </Variant>
    </Variants>
  );
}

export function AddressFieldPage() {
  const [draft, setDraft] = useState("");
  const [entries, setEntries] = useState<AddressFieldProps["entries"]>([
    { key: "aisha@example.com", label: "aisha@example.com" },
  ]);
  return (
    <Variants>
      <Variant name="Emails, joined to the list">
        <AddressField
          label="Invite by email"
          kind="email"
          value={draft}
          onChange={setDraft}
          addLabel="Add"
          onAdd={() => {
            if (draft === "") return;
            setEntries([...entries, { key: draft, label: draft }]);
            setDraft("");
          }}
          entries={entries}
          onRemove={(key) =>
            setEntries(entries.filter((entry) => entry.key !== key))
          }
        />
      </Variant>
    </Variants>
  );
}
