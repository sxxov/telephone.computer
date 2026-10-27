import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../../theme/useTheme";
import {
  Chip,
  ChipBar,
  SegmentedControl,
  Surface,
  Switch,
  type ChipBarProps,
  type ChipProps,
  type SegmentedControlProps,
  type SwitchProps,
} from "../../index";
import { Cluster, NOTHING, Variant, Variants } from "../Demo";

type ChipRow = { name: string; chips: readonly ChipProps[] };

const CHIP_ROWS: readonly ChipRow[] = [
  {
    name: "A fact (no press): a label in the secondary grey, no container",
    chips: [{ label: "Yours" }, { label: "Shared by Mei", icon: "person" }],
  },
  {
    name: "Filters: chosen, not chosen, with an icon",
    chips: [
      { label: "All", selected: true, onPress: NOTHING },
      { label: "Work", selected: false, onPress: NOTHING },
      { label: "Family", icon: "home", selected: false, onPress: NOTHING },
    ],
  },
  {
    name: "A small action is the small secondary Button (the red Clear is on the Button page)",
    chips: [
      { label: "Sources", onPress: NOTHING },
      { label: "Add", icon: "add", onPress: NOTHING },
    ],
  },
  {
    name: "Removable entries, the remove mark inside: remove only, press and remove",
    chips: [
      { label: "aisha@example.com", onRemove: NOTHING },
      { label: "Mei", onPress: NOTHING, onRemove: NOTHING },
    ],
  },
];

/** The pills that take a press, for the samples on other surfaces. */
const PRESSED_PILLS: readonly ChipProps[] = [
  { label: "All", selected: true, onPress: NOTHING },
  { label: "Work", selected: false, onPress: NOTHING },
  { label: "Mei", onPress: NOTHING, onRemove: NOTHING },
];

export function ChipPage() {
  return (
    <Variants>
      {CHIP_ROWS.map((row: r<ChipRow>) => (
        <Variant key={row.name} name={row.name}>
          <Cluster>
            {row.chips.map((chip: r<ChipProps>) => (
              <Chip key={chip.label} {...chip} />
            ))}
          </Cluster>
        </Variant>
      ))}
      <Variant name="On a raised group: the group's inset tone">
        <Surface level="raised" shape="card" padding="item">
          <Cluster>
            {PRESSED_PILLS.map((chip: r<ChipProps>) => (
              <Chip key={chip.label} {...chip} />
            ))}
          </Cluster>
        </Surface>
      </Variant>
      <Variant name="In a sheet: the inset tone of the sheet's own pair">
        <Surface level="base" context="modal" shape="card" padding="item">
          <Cluster>
            {PRESSED_PILLS.map((chip: r<ChipProps>) => (
              <Chip key={chip.label} {...chip} />
            ))}
          </Cluster>
        </Surface>
      </Variant>
    </Variants>
  );
}

/** A bar runs edge to edge on a screen: the demo undoes the page's side padding around it. */
function Bleed(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View style={{ marginHorizontal: -theme.spacing[4] }}>
      {props.children}
    </View>
  );
}

const SPACES: ChipBarProps["items"] = [
  { key: "all", label: "All", count: 12 },
  { key: "work", label: "Work", icon: "work", count: 3 },
  { key: "family", label: "Family", icon: "home" },
  { key: "school", label: "School", icon: "school", count: 120 },
  { key: "travel", label: "Travel", icon: "travel" },
  { key: "club", label: "Book club" },
];

export function ChipBarPage() {
  const [selected, setSelected] = useState("all");
  const [few, setFew] = useState("work");
  return (
    <Variants>
      <Variant name="Spaces with counts, the add pill last (scrolls sideways)">
        <Bleed>
          <ChipBar
            items={SPACES}
            selected={selected}
            onChange={setSelected}
            add={{ label: "New Space", onPress: NOTHING }}
            accessibilityLabel="Spaces"
          />
        </Bleed>
      </Variant>
      <Variant name="Two filters and the add pill">
        <Bleed>
          <ChipBar
            items={SPACES.slice(0, 2)}
            selected={few}
            onChange={setFew}
            add={{ label: "New Space", onPress: NOTHING }}
            accessibilityLabel="Spaces"
          />
        </Bleed>
      </Variant>
      <Variant name="Two filters, no add pill">
        <Bleed>
          <ChipBar
            items={SPACES.slice(1, 3)}
            selected="family"
            onChange={NOTHING}
            accessibilityLabel="Spaces"
          />
        </Bleed>
      </Variant>
    </Variants>
  );
}

export function SwitchPage() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const switches: readonly (SwitchProps & { name: string })[] = [
    { name: "On", value: on, onChange: setOn, accessibilityLabel: "Sync" },
    {
      name: "Off",
      value: off,
      onChange: setOff,
      accessibilityLabel: "Notifications",
    },
    {
      name: "Disabled, on",
      value: true,
      onChange: NOTHING,
      disabled: true,
      accessibilityLabel: "Backups",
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
      <Variant name="Two choices that are not filters (Monthly or Yearly, §0 R-7)">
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
