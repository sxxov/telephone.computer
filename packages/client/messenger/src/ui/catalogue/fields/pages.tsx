import { useState } from "react";
import { View } from "react-native";
import { FormSection } from "../../lists/FormSection";
import {
  AddressField,
  FieldClear,
  FormScreen,
  MessageInput,
  PhoneNumberField,
  TextField,
  type AddressFieldProps,
  type MessageInputProps,
  type PhoneNumberFieldProps,
  type TextFieldProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";
import { Surface } from "../../primitives/Surface";
import { Text } from "../../primitives/Text";

// The fields are rows of a native form, so their pages are forms: one section
// per state, its title naming the state. The sections are of fields, so
// Android draws them on the page, as the screens that use them do.

type Sample = Omit<TextFieldProps, "onChange"> & { state: string };

const STATES: readonly Sample[] = [
  {
    state: "Empty",
    label: "Name",
    kind: "name",
    value: "",
    placeholder: "Your name",
  },
  {
    state: "Typed",
    label: "Name",
    kind: "name",
    value: "Aisha Rahman",
    maxLength: 40,
  },
  {
    state: "Supporting",
    label: "Email",
    kind: "email",
    value: "",
    placeholder: "name@example.com",
    supporting: "We send the receipt here.",
  },
  {
    state: "Error",
    label: "Invitation code",
    kind: "code",
    value: "48213",
    error: "That code has expired.",
  },
  {
    state: "Disabled",
    label: "Space name",
    kind: "name",
    value: "Family",
    disabled: true,
  },
  {
    state: "Prefix",
    label: "Phone number",
    kind: "phone",
    value: "12 345 6789",
    prefix: "+60",
  },
  {
    state: "Trailing action",
    label: "Email",
    kind: "email",
    value: "aisha@",
    trailingAction: { label: "Add address", icon: "add", onPress: NOTHING },
  },
  {
    state: "Trailing word",
    label: "Code",
    kind: "code",
    value: "",
    placeholder: "6 digits",
    trailingAction: { label: "Paste", onPress: NOTHING },
  },
];

function Field(props: r<Sample>) {
  const { state, ...field } = props;
  const [value, setValue] = useState(field.value);
  return (
    <FormSection title={state} fields>
      <TextField {...field} value={value} onChange={setValue} />
    </FormSection>
  );
}

export function TextFieldPage() {
  return (
    <FormScreen>
      {STATES.map((sample: r<Sample>) => (
        <Field key={sample.state} {...sample} />
      ))}
    </FormScreen>
  );
}

const LONG =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them. Can you take the budget part?";

function Input(props: r<Omit<MessageInputProps, "onChange">>) {
  const [value, setValue] = useState(props.value);
  return <MessageInput {...props} value={value} onChange={setValue} />;
}

export function MessageInputPage() {
  return (
    <Variants>
      <Variant name="Empty">
        <Input value="" placeholder="Message" />
      </Variant>
      <Variant name="Typed, one line">
        <Input value="On my way" placeholder="Message" />
      </Variant>
      <Variant name="Long: grows to six lines, then scrolls">
        <Input value={`${LONG} ${LONG}`} placeholder="Message" />
      </Variant>
      <Variant name="Up to three lines (Ask)">
        <Input value={LONG} placeholder="Ask anything" lines={{ max: 3 }} />
      </Variant>
      <Variant name="Disabled">
        <Input value="" placeholder="Sending is not available here" disabled />
      </Variant>
    </Variants>
  );
}

const COUNTRIES: PhoneNumberFieldProps["countries"] = [
  { code: "MY", name: "Malaysia", dial: "+60" },
  { code: "SG", name: "Singapore", dial: "+65" },
  { code: "ID", name: "Indonesia", dial: "+62" },
];

function Phone(props: r<{ state: string; number: string; error?: string }>) {
  const [phone, setPhone] = useState<PhoneNumberFieldProps["value"]>({
    country: "MY",
    number: props.number,
  });
  return (
    <FormSection title={props.state} fields>
      <PhoneNumberField
        label="Phone number"
        value={phone}
        onChange={setPhone}
        countries={COUNTRIES}
        supporting="WhatsApp sends a code to this number."
        {...(props.error === undefined ? {} : { error: props.error })}
      />
    </FormSection>
  );
}

export function PhoneNumberFieldPage() {
  // The country picker draws at the root (`DialogHost`), never as one of the form's rows.
  return (
    <FormScreen>
      <Phone state="Empty" number="" />
      <Phone state="Typed" number="12 345 6789" />
      <Phone state="Error" number="12" error="That number is too short." />
    </FormScreen>
  );
}

type AddressSample = {
  state: string;
  entries: AddressFieldProps["entries"];
  error?: string;
  /** An add is being sent: the add action waits. */
  busy?: boolean;
};

function Addresses(props: r<AddressSample>) {
  const [draft, setDraft] = useState("");
  const [entries, setEntries] = useState(props.entries);
  return (
    <FormSection
      title={props.state}
      footer="Invites go out as you add them."
      fields
    >
      <AddressField
        label="Email"
        kind="email"
        placeholder="name@example.com"
        value={draft}
        onChange={setDraft}
        addLabel="Add address"
        onAdd={() => {
          if (draft.trim() === "") return;
          setEntries([...entries, { key: draft, label: draft }]);
          setDraft("");
        }}
        entries={entries}
        onRemove={(key: string) =>
          setEntries(entries.filter((entry) => entry.key !== key))
        }
        {...(props.error === undefined ? {} : { error: props.error })}
        {...(props.busy === true ? { busy: true } : {})}
      />
    </FormSection>
  );
}

export function AddressFieldPage() {
  return (
    <FormScreen>
      <Addresses
        state="Two added, joined to the field"
        entries={[
          { key: "aisha@example.com", label: "aisha@example.com" },
          { key: "ben@example.com", label: "ben@example.com" },
        ]}
      />
      <Addresses state="Empty" entries={[]} />
      <Addresses
        state="Error"
        entries={[]}
        error="That address is already invited."
      />
      <Addresses
        state="Sending an add"
        entries={[{ key: "aisha@example.com", label: "aisha@example.com" }]}
        busy
      />
    </FormScreen>
  );
}

/**
 * The clear control at the end of a field that holds text, beside the words it clears (T15, T18): on iOS the system's
 * clear button (a filled circle with a cross, tertiary), on Android Material's close; each keeps the touch target.
 */
export function FieldClearPage() {
  return (
    <Variants>
      <Variant name="In a field, beside the words it clears (the field's fill, corner and insets)">
        <Surface level="inset" padding={{ horizontal: "item" }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text textStyle="body">What about Friday?</Text>
            <FieldClear label="Clear" onPress={NOTHING} />
          </View>
        </Surface>
      </Variant>
    </Variants>
  );
}
