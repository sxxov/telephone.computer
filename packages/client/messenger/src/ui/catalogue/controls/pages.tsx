import { useState } from "react";
import {
  ActionArea,
  Button,
  Chip,
  ChipBar,
  IconButton,
  LinkText,
  SegmentedControl,
  Switch,
  Text,
  useBarActions,
  type ActionAreaProps,
  type BarActionsOptions,
  type ButtonProps,
  type ChipBarProps,
  type ChipProps,
  type IconButtonProps,
  type LinkTextProps,
  type SegmentedControlProps,
  type SwitchProps,
} from "../../index";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const BUTTONS: readonly (ButtonProps & { name: string })[] = [
  { name: "Primary", label: "Continue", emphasis: "primary", onPress: NOTHING },
  {
    name: "Primary, large",
    label: "Continue",
    emphasis: "primary",
    size: "large",
    onPress: NOTHING,
  },
  { name: "Secondary (default)", label: "See all plans", onPress: NOTHING },
  {
    name: "Secondary, destructive",
    label: "Leave Space",
    tone: "destructive",
    onPress: NOTHING,
  },
  {
    name: "Tertiary",
    label: "Restore purchase",
    emphasis: "tertiary",
    onPress: NOTHING,
  },
  {
    name: "Tertiary, destructive",
    label: "Delete",
    emphasis: "tertiary",
    tone: "destructive",
    onPress: NOTHING,
  },
  {
    name: "Small, with an icon",
    label: "Link",
    icon: "link",
    size: "small",
    onPress: NOTHING,
  },
  {
    name: "Busy",
    label: "Saving",
    emphasis: "primary",
    busy: true,
    onPress: NOTHING,
  },
  {
    name: "Disabled",
    label: "Continue",
    emphasis: "primary",
    disabled: true,
    onPress: NOTHING,
  },
];

export function ButtonPage() {
  return (
    <Variants>
      {BUTTONS.map(({ name, ...button }) => (
        <Variant key={name} name={name}>
          <Button {...button} />
        </Variant>
      ))}
    </Variants>
  );
}

const ICON_BUTTONS: readonly (IconButtonProps & { name: string })[] = [
  {
    name: "Primary (send)",
    icon: "send",
    accessibilityLabel: "Send",
    emphasis: "primary",
    onPress: NOTHING,
  },
  {
    name: "Secondary (default)",
    icon: "add",
    accessibilityLabel: "Attach",
    onPress: NOTHING,
  },
  {
    name: "Tertiary",
    icon: "close",
    accessibilityLabel: "Close",
    emphasis: "tertiary",
    onPress: NOTHING,
  },
  {
    name: "Destructive",
    icon: "trash",
    accessibilityLabel: "Delete",
    tone: "destructive",
    onPress: NOTHING,
  },
  {
    name: "Small",
    icon: "more",
    accessibilityLabel: "More",
    size: "small",
    onPress: NOTHING,
  },
  {
    name: "Disabled",
    icon: "send",
    accessibilityLabel: "Send, disabled",
    disabled: true,
    onPress: NOTHING,
  },
];

export function IconButtonPage() {
  return (
    <Variants>
      {ICON_BUTTONS.map(({ name, ...button }) => (
        <Variant key={name} name={name}>
          <IconButton {...button} />
        </Variant>
      ))}
    </Variants>
  );
}

const LINK: LinkTextProps = { label: "Terms of Service", onPress: NOTHING };

export function LinkTextPage() {
  return (
    <Variants>
      <Variant name="Inside prose">
        <Text textStyle="supporting" tone="secondary">
          By continuing you agree to our <LinkText {...LINK} />.
        </Text>
      </Variant>
    </Variants>
  );
}

const BAR: BarActionsOptions = {
  close: NOTHING,
  trailing: [{ label: "Done", onPress: NOTHING }],
  menu: {
    accessibilityLabel: "More options",
    items: [
      { key: "restore", label: "Restore purchase" },
      { key: "leave", label: "Leave Space", tone: "destructive" },
    ],
    onSelect: NOTHING,
  },
};

export function UseBarActionsPage() {
  const bar = useBarActions(BAR);
  return (
    <Variants>
      {bar}
      <Note>This page's bar: Close, Done and a menu.</Note>
    </Variants>
  );
}

const AREAS: Readonly<Record<string, ActionAreaProps>> = {
  "Primary alone": { primary: { label: "Continue", onPress: NOTHING } },
  "Primary and secondary": {
    primary: { label: "Subscribe", onPress: NOTHING },
    secondary: { label: "See all plans", onPress: NOTHING },
  },
  "Primary and a text secondary": {
    primary: { label: "Turn on notifications", onPress: NOTHING },
    secondary: { label: "Not now", emphasis: "tertiary", onPress: NOTHING },
  },
};

const FIRST_AREA: ActionAreaProps = {
  primary: { label: "Continue", onPress: NOTHING },
};

export function ActionAreaPage() {
  const [shown, setShown] = useState("Primary alone");
  return (
    <Variants>
      <Note>One area per screen; pick which one this page shows.</Note>
      <Cluster>
        {Object.keys(AREAS).map((name) => (
          <Chip
            key={name}
            label={name}
            selected={name === shown}
            onPress={() => setShown(name)}
          />
        ))}
      </Cluster>
      <ActionArea {...(AREAS[shown] ?? FIRST_AREA)} />
    </Variants>
  );
}

const CHIPS: readonly (ChipProps & { name: string })[] = [
  { name: "Plain", label: "Work" },
  { name: "Selected", label: "Work", selected: true, onPress: NOTHING },
  { name: "With an icon", label: "Family", icon: "home", onPress: NOTHING },
  { name: "Removable", label: "aisha@example.com", onRemove: NOTHING },
  {
    name: "Destructive action",
    label: "Clear",
    tone: "destructive",
    onPress: NOTHING,
  },
];

export function ChipPage() {
  return (
    <Variants>
      {CHIPS.map(({ name, ...chip }) => (
        <Variant key={name} name={name}>
          <Chip {...chip} />
        </Variant>
      ))}
    </Variants>
  );
}

const SPACES: ChipBarProps["items"] = [
  { key: "all", label: "All" },
  { key: "work", label: "Work", icon: "work" },
  { key: "family", label: "Family", icon: "home" },
  { key: "school", label: "School", icon: "school" },
  { key: "travel", label: "Travel", icon: "travel" },
];

export function ChipBarPage() {
  const [selected, setSelected] = useState("all");
  return (
    <Variants>
      <Variant name="Spaces, the add pill last">
        <ChipBar
          items={SPACES}
          selected={selected}
          onChange={setSelected}
          add={{ label: "New Space", onPress: NOTHING }}
          accessibilityLabel="Spaces"
        />
      </Variant>
    </Variants>
  );
}

export function SwitchPage() {
  const [on, setOn] = useState(true);
  const switches: readonly (SwitchProps & { name: string })[] = [
    {
      name: "On or off",
      value: on,
      onChange: setOn,
      accessibilityLabel: "Notifications",
    },
    {
      name: "Disabled",
      value: true,
      onChange: NOTHING,
      disabled: true,
      accessibilityLabel: "Sync",
    },
  ];
  return (
    <Variants>
      {switches.map(({ name, ...one }) => (
        <Variant key={name} name={name}>
          <Switch {...one} />
        </Variant>
      ))}
    </Variants>
  );
}

const PERIODS: SegmentedControlProps["items"] = [
  { key: "month", label: "Monthly" },
  { key: "year", label: "Yearly" },
];

export function SegmentedControlPage() {
  const [period, setPeriod] = useState("month");
  return (
    <Variants>
      <Variant name="Two choices">
        <SegmentedControl
          items={PERIODS}
          selected={period}
          onChange={setPeriod}
          accessibilityLabel="Billing period"
        />
      </Variant>
    </Variants>
  );
}
