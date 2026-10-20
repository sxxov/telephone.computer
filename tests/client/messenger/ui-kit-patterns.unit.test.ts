import { folderContract, noop } from "./ui-kit.support";

// RFC §7.8: ProfileHeader and ActionTiles, SelectableList and SelectedStrip, ChoiceCard, CodeDisplay,
// IconList and BulletList, SearchablePickerSheet. (The illustration parts move in with UL-17.)
const RFC = [
  "ActionTiles",
  "BulletList",
  "ChoiceCard",
  "CodeDisplay",
  "IconList",
  "ProfileHeader",
  "SearchablePickerSheet",
  "SelectableList",
  "SelectedStrip",
];

const people = [
  { key: "a", name: "Aisha", badge: "whatsapp" },
  { key: "b", name: "Ben" },
];

folderContract("patterns", RFC, {
  ActionTiles: {
    props: {
      actions: [{ key: "mute", label: "Mute", icon: "mute", onPress: noop }],
    },
    shows: "Mute",
  },
  BulletList: {
    props: { items: ["Unlimited Spaces"] },
    shows: "Unlimited Spaces",
  },
  ChoiceCard: {
    props: {
      title: "Yearly",
      price: "RM 99 a year",
      bullets: ["Two months free"],
      selected: true,
      onPress: noop,
    },
    shows: "RM 99 a year",
  },
  CodeDisplay: {
    props: { value: "ABCD-1234", copyLabel: "Copy code", onCopy: noop },
    shows: "ABCD-1234",
  },
  IconList: {
    props: { items: [{ icon: "lock", text: "Private by design" }] },
    shows: "Private by design",
  },
  ProfileHeader: {
    props: {
      name: "Aisha",
      subtitle: "WhatsApp",
      badge: "whatsapp",
      onPhotoPress: noop,
      actions: [
        { key: "search", label: "Search", icon: "search", onPress: noop },
      ],
    },
    shows: "Aisha",
  },
  SearchablePickerSheet: {
    props: {
      open: true,
      onDismiss: noop,
      title: "Country",
      choices: [{ key: "MY", title: "Malaysia", subtitle: "+60" }],
      selected: "MY",
      onChange: noop,
      search: { value: "", onChange: noop, placeholder: "Search" },
    },
    shows: "Malaysia",
  },
  SelectableList: {
    props: {
      title: "Choose chats",
      help: "Pick the chats to share.",
      items: people,
      selected: ["a"],
      onChange: noop,
      selectAllLabel: "Select All",
      search: { value: "", onChange: noop, placeholder: "Search" },
      action: { primary: { label: "Next", onPress: noop } },
    },
    shows: "Select All",
  },
  SelectedStrip: {
    props: { items: people, onRemove: noop },
    shows: "Remove Ben",
  },
});
