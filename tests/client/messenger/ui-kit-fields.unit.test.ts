import { folderContract, noop } from "./ui-kit.support";

// RFC §7.4: TextField, MessageInput, SearchField, AddressField, PhoneNumberField.
const RFC = [
  "AddressField",
  "MessageInput",
  "PhoneNumberField",
  "SearchField",
  "TextField",
];

folderContract("fields", RFC, {
  AddressField: {
    props: {
      label: "Email",
      kind: "email",
      value: "",
      onChange: noop,
      addLabel: "Add",
      onAdd: noop,
      entries: [{ key: "a", label: "aisha@example.com" }],
      onRemove: noop,
    },
    shows: "aisha@example.com",
  },
  MessageInput: {
    props: { value: "", onChange: noop, placeholder: "Message" },
    shows: "Message",
  },
  PhoneNumberField: {
    props: {
      label: "Phone number",
      value: { country: "MY", number: "123" },
      onChange: noop,
      countries: [{ code: "MY", name: "Malaysia", dial: "+60" }],
    },
    shows: "+60",
  },
  SearchField: {
    props: {
      value: "",
      onChange: noop,
      placeholder: "Search",
      placement: "header",
    },
    shows: "Search",
  },
  TextField: {
    props: {
      label: "Name",
      value: "Aisha",
      onChange: noop,
      kind: "name",
      error: "Enter a name",
    },
    shows: "Enter a name",
  },
});
