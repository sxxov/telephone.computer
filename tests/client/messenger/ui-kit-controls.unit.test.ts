import { folderContract, noop } from "./ui-kit.support";

// RFC §7.2: Button, IconButton, LinkText, bar actions, ActionArea, Chip, ChipBar; and Switch and SegmentedControl (§5.1).
const RFC = [
  "ActionArea",
  "Button",
  "Chip",
  "ChipBar",
  "ChipBarSkeleton",
  "IconButton",
  "LinkText",
  "SegmentedControl",
  "Switch",
  "useBarActions",
];

folderContract("controls", RFC, {
  ActionArea: {
    props: {
      primary: { label: "Continue", onPress: noop },
      secondary: { label: "Not now", onPress: noop, emphasis: "tertiary" },
    },
    shows: "Continue",
  },
  Button: {
    props: {
      label: "Delete",
      emphasis: "secondary",
      tone: "destructive",
      onPress: noop,
    },
    shows: "Delete",
  },
  Chip: {
    props: {
      label: "Work",
      icon: "work",
      selected: true,
      onPress: noop,
      onRemove: noop,
    },
    shows: "Work",
  },
  ChipBarSkeleton: {
    props: {
      pills: [{ label: "All", digits: 2 }, { label: "Work" }],
      add: true,
    },
  },
  ChipBar: {
    props: {
      items: [
        { key: "all", label: "All" },
        { key: "work", label: "Work" },
      ],
      selected: "all",
      onChange: noop,
      add: { label: "New Space", onPress: noop },
      accessibilityLabel: "Spaces",
    },
    shows: "New Space",
    symbols: ["add"],
  },
  IconButton: {
    props: {
      icon: "send",
      accessibilityLabel: "Send",
      emphasis: "primary",
      onPress: noop,
    },
    shows: "Send",
    symbols: ["send"],
  },
  LinkText: { props: { label: "Terms", onPress: noop }, shows: "Terms" },
  SegmentedControl: {
    props: {
      items: [
        { key: "month", label: "Monthly" },
        { key: "year", label: "Yearly" },
      ],
      selected: "month",
      onChange: noop,
      accessibilityLabel: "Billing period",
    },
    shows: "Monthly",
  },
  Switch: {
    props: { value: true, onChange: noop, accessibilityLabel: "Notifications" },
    shows: "Notifications",
  },
  useBarActions: {
    hook: true,
    props: {
      close: noop,
      trailing: [{ label: "Done", onPress: noop }],
      menu: {
        accessibilityLabel: "More options",
        items: [{ key: "restore", label: "Restore purchase" }],
        onSelect: noop,
      },
    },
    shows: "Done",
  },
});
