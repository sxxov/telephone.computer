import { useState } from "react";
import { View } from "react-native";
import { ButtonGroup } from "../../components/ButtonGroup";
import { LetterIndex } from "../../components/LetterIndex";
import { OverflowMenu } from "../../components/OverflowMenu";
import { PageDots } from "../../components/PageDots";
import { SearchField } from "../../components/SearchField";
import { SegmentedControl } from "../../components/SegmentedControl";
import { SelectMark } from "../../components/SelectMark";
import { SelectMenu } from "../../components/SelectMenu";
import { Checkbox, Radio } from "../../components/SelectionControls";
import { StepProgress } from "../../components/StepProgress";
import { TabCarousel } from "../../components/TabCarousel";
import { Text } from "../../components/Text";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const PLANS = [
  { key: "personal", label: "Personal" },
  { key: "team", label: "Team" },
  { key: "company", label: "Company" },
] as const;
const PERIODS = [
  { key: "monthly", label: "Monthly" },
  { key: "yearly", label: "Yearly" },
] as const;
const LONG_OPTIONS = [
  { key: "a", label: "Every message in the chat" },
  { key: "b", label: "Only the ones I starred" },
] as const;
const SORTS = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
] as const;
const ACTIONS = [
  { key: "read", label: "Mark all as read" },
  { key: "mute", label: "Mute notifications" },
  { key: "unlink", label: "Unlink this app" },
] as const;
const TABS = [
  { key: "all", label: "All", count: 9 },
  { key: "family", label: "Family", count: 7 },
  { key: "work", label: "Work", count: 1 },
] as const;
const MANY_TABS = [
  { key: "all", label: "All", count: 120 },
  { key: "family", label: "Family" },
  { key: "work", label: "Work", count: 0 },
  { key: "friends", label: "Friends" },
  { key: "club", label: "Badminton club" },
  { key: "school", label: "School parents and teachers" },
] as const;
const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];

export function SegmentedControlPage() {
  const [period, setPeriod] = useState<string>("monthly");
  const [plan, setPlan] = useState<string>("team");
  const [long, setLong] = useState<string>("a");
  return (
    <Variants>
      <Variant name="Two options">
        <SegmentedControl
          label="Billing period"
          options={PERIODS}
          selected={period}
          onSelect={setPeriod}
        />
      </Variant>
      <Variant name="Three options">
        <SegmentedControl
          label="Plan"
          options={PLANS}
          selected={plan}
          onSelect={setPlan}
        />
      </Variant>
      <Variant name="Long labels">
        <SegmentedControl
          label="Scope"
          options={LONG_OPTIONS}
          selected={long}
          onSelect={setLong}
        />
      </Variant>
    </Variants>
  );
}

export function ButtonGroupPage() {
  const [plan, setPlan] = useState<string>("team");
  const [long, setLong] = useState<string>("b");
  return (
    <Variants>
      <Variant name="Three options (iOS draws the segmented control)">
        <ButtonGroup
          label="Plan"
          options={PLANS}
          selected={plan}
          onSelect={setPlan}
        />
      </Variant>
      <Variant name="Long labels">
        <ButtonGroup
          label="Scope"
          options={LONG_OPTIONS}
          selected={long}
          onSelect={setLong}
        />
      </Variant>
    </Variants>
  );
}

export function SelectMarkPage() {
  return (
    <Variants>
      <Variant name="In a row: checked, unchecked">
        <Cluster>
          <SelectMark checked />
          <SelectMark checked={false} />
        </Cluster>
        <Note>iOS draws a mark only on a picked row.</Note>
      </Variant>
      <Variant name="Standalone: checked, unchecked">
        <Cluster>
          <SelectMark checked standalone />
          <SelectMark checked={false} standalone />
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function CheckboxPage() {
  const [checked, setChecked] = useState(true);
  return (
    <Variants>
      <Variant name="Checked (tap to change)">
        <Checkbox checked={checked} onChange={setChecked} label="Select Mum" />
      </Variant>
      <Variant name="Unchecked">
        <Checkbox checked={false} onChange={NOTHING} label="Select Dad" />
      </Variant>
      <Variant name="Disabled: checked, unchecked">
        <Cluster>
          <Checkbox checked disabled onChange={NOTHING} label="Select Mum" />
          <Checkbox
            checked={false}
            disabled
            onChange={NOTHING}
            label="Select Dad"
          />
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function RadioPage() {
  const [plan, setPlan] = useState("team");
  return (
    <Variants>
      <Variant name="A group (tap to change)">
        <Cluster>
          {PLANS.map((option) => (
            <Radio
              key={option.key}
              selected={plan === option.key}
              onSelect={() => setPlan(option.key)}
              label={option.label}
            />
          ))}
        </Cluster>
      </Variant>
      <Variant name="Disabled: selected, not selected">
        <Cluster>
          <Radio selected disabled onSelect={NOTHING} label="Team" />
          <Radio
            selected={false}
            disabled
            onSelect={NOTHING}
            label="Personal"
          />
        </Cluster>
      </Variant>
    </Variants>
  );
}

export function SelectMenuPage() {
  const [sort, setSort] = useState<string>("relevance");
  return (
    <Variants>
      <Variant name="In the control layer">
        <SelectMenu
          icon="sort"
          label="Sort results"
          options={SORTS}
          selected={sort}
          onSelect={setSort}
        />
      </Variant>
      <Variant name="In content (a list's header)">
        <SelectMenu
          icon="sort"
          label="Sort results"
          options={SORTS}
          selected={sort}
          onSelect={setSort}
          inContent
        />
      </Variant>
      <Variant name="Long option labels">
        <SelectMenu
          icon="sort"
          label="Scope"
          options={LONG_OPTIONS}
          selected="a"
          onSelect={NOTHING}
        />
      </Variant>
    </Variants>
  );
}

export function OverflowMenuPage() {
  return (
    <Variants>
      <Variant name="Three actions">
        <OverflowMenu label="More actions" items={ACTIONS} onSelect={NOTHING} />
      </Variant>
      <Variant name="One action">
        <OverflowMenu
          label="More actions"
          items={ACTIONS.slice(0, 1)}
          onSelect={NOTHING}
        />
      </Variant>
      <Variant name="No actions (the button is left out)">
        <OverflowMenu label="More actions" items={[]} onSelect={NOTHING} />
      </Variant>
    </Variants>
  );
}

export function TabCarouselPage() {
  const [tab, setTab] = useState("all");
  const [many, setMany] = useState("family");
  return (
    <Variants>
      <Variant name="Counts and a trailing button">
        <TabCarousel
          label="Chat views"
          tabs={TABS}
          selected={tab}
          onSelect={setTab}
          trailing={{ label: "New Space", onPress: NOTHING }}
        />
      </Variant>
      <Variant name="No trailing button">
        <TabCarousel
          label="Chat views"
          tabs={TABS}
          selected="work"
          onSelect={NOTHING}
        />
      </Variant>
      <Variant name="Many tabs, long labels, a count of 120, none or zero">
        <TabCarousel
          label="Chat views"
          tabs={MANY_TABS}
          selected={many}
          onSelect={setMany}
          trailing={{ label: "New Space", onPress: NOTHING }}
        />
      </Variant>
    </Variants>
  );
}

export function PageDotsPage() {
  const [page, setPage] = useState(1);
  return (
    <Variants>
      <Variant name="Three pages (tap a dot)">
        <PageDots count={3} current={page} onSelect={setPage} />
      </Variant>
      <Variant name="First page of five">
        <PageDots count={5} current={0} onSelect={NOTHING} />
      </Variant>
      <Variant name="Last page of five">
        <PageDots count={5} current={4} onSelect={NOTHING} />
      </Variant>
    </Variants>
  );
}

export function StepProgressPage() {
  return (
    <Variants>
      <Variant name="Step 1 of 4">
        <StepProgress step={1} total={4} />
      </Variant>
      <Variant name="Step 2 of 4">
        <StepProgress step={2} total={4} />
      </Variant>
      <Variant name="Last step">
        <StepProgress step={4} total={4} />
      </Variant>
      <Variant name="Two steps">
        <StepProgress step={1} total={2} />
      </Variant>
    </Variants>
  );
}

export function SearchFieldPage() {
  return (
    <Variants>
      <Variant name="Default">
        <SearchField placeholder="Search chats" onChange={NOTHING} />
      </Variant>
      <Variant name="Long placeholder">
        <SearchField
          placeholder="Search every message in every chat you have linked to this phone"
          onChange={NOTHING}
        />
      </Variant>
    </Variants>
  );
}

export function LetterIndexPage() {
  const theme = useTheme();
  const [letter, setLetter] = useState("A");
  return (
    <Variants>
      <Variant name="A to Z and # (drag along the strip)">
        <View style={{ flexDirection: "row", gap: theme.space.lg }}>
          <Text role="headline">Jumped to {letter}</Text>
          <LetterIndex letters={LETTERS} onSelect={setLetter} />
        </View>
      </Variant>
      <Variant name="A few letters">
        <LetterIndex letters={["A", "M", "Z"]} onSelect={NOTHING} />
      </Variant>
    </Variants>
  );
}
