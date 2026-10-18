import { useState } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../components/ActivityLabel";
import { ButtonGroup } from "../components/ButtonGroup";
import { Chip } from "../components/Chip";
import { Fab } from "../components/Fab";
import { Loading } from "../components/Loading";
import { PrimaryButton } from "../components/PrimaryButton";
import { ProgressBar } from "../components/ProgressBar";
import { SearchField } from "../components/SearchField";
import { SecondaryButton } from "../components/SecondaryButton";
import { SectionHeader } from "../components/SectionHeader";
import { Checkbox, Radio } from "../components/SelectionControls";
import { SelectMenu } from "../components/SelectMenu";
import { BottomSheet, SheetHandle } from "../components/Sheet";
import { Snackbar } from "../components/Snackbar";
import { Text } from "../components/Text";
import { CORNER } from "../theme/expressive";
import { useTheme } from "../theme/useTheme";

const NOTHING = () => undefined;
const SORTS = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
] as const;
const PLANS = [
  { key: "personal", label: "Personal" },
  { key: "team", label: "Team" },
  { key: "company", label: "Company" },
] as const;

function Buttons() {
  const [plan, setPlan] = useState<string>("team");
  return (
    <View style={{ gap: 12 }}>
      <PrimaryButton label="Medium · Continue" onPress={NOTHING} />
      <PrimaryButton label="Small · Add" onPress={NOTHING} size="small" />
      <ButtonGroup
        label="Plan"
        options={PLANS}
        selected={plan}
        onSelect={setPlan}
      />
    </View>
  );
}

function Selection() {
  const [checked, setChecked] = useState(true);
  const [plan, setPlan] = useState("team");
  const [sort, setSort] = useState<string>("relevance");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Checkbox checked={checked} onChange={setChecked} label="Select Mum" />
      <Radio
        selected={plan === "personal"}
        onSelect={() => setPlan("personal")}
        label="Personal"
      />
      <Radio
        selected={plan === "team"}
        onSelect={() => setPlan("team")}
        label="Team"
      />
      <SelectMenu
        icon="sort"
        label="Sort results"
        options={SORTS}
        selected={sort}
        onSelect={setSort}
      />
    </View>
  );
}

function Progress() {
  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", gap: 24, alignItems: "center" }}>
        <Loading label="Loading" />
        <Loading label="Loading" contained />
      </View>
      <ProgressBar value={0.4} label="Importing chats" />
      <ActivityLabel label="Reading chats…" />
    </View>
  );
}

/** The top of a sheet, as a sheet route's content starts on Android: the drag handle over a title. */
function SheetTop() {
  const theme = useTheme();
  return (
    <View
      style={{
        backgroundColor: theme.tokens.popover,
        borderTopLeftRadius: CORNER.extraLarge,
        borderTopRightRadius: CORNER.extraLarge,
        paddingHorizontal: theme.space.lg,
        paddingBottom: theme.space.lg,
      }}
    >
      <SheetHandle />
      <Text role="title">Sources</Text>
    </View>
  );
}

function Sheets(props: r<{ onSnack: (message: string) => void }>) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 12 }}>
      <SheetTop />
      <SecondaryButton
        label="Open a bottom sheet"
        onPress={() => setOpen(true)}
      />
      <SecondaryButton
        label="Show a snackbar"
        onPress={() => props.onSnack("Saved to Family memories")}
      />
      <BottomSheet open={open} onDismiss={() => setOpen(false)}>
        <View style={{ padding: theme.space.lg, gap: theme.space.sm }}>
          <Text role="title">Message memories</Text>
          <Text role="body" color="mutedForeground">
            Ben said: Morning all, the client moved the review to Friday
          </Text>
        </View>
      </BottomSheet>
    </View>
  );
}

/**
 * The controls of the Material 3 Expressive kit (ui.md 1.10): button sizes and
 * a button group, checkbox, radio and a menu with a chosen item, the inline
 * search bar, chips, the loading and progress indicators, a sheet with its
 * drag handle, a snackbar and the FAB. Each is the platform's own component.
 */
export function ControlsCatalogue() {
  const [snack, setSnack] = useState<string | null>(null);
  return (
    <>
      <SectionHeader title="Expressive buttons" />
      <Buttons />
      <SectionHeader title="Selection and menus" />
      <Selection />
      <SectionHeader title="Search" />
      <SearchField placeholder="Search chats" onChange={NOTHING} />
      <SectionHeader title="Chips" />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Chip label="Yours" tone="tint" strong />
        <Chip label="Project Falcon · Oct 19" />
      </View>
      <SectionHeader title="Progress" />
      <Progress />
      <SectionHeader title="Sheets and snackbars" />
      <Sheets onSnack={setSnack} />
      <Snackbar message={snack} action={{ label: "Undo", onPress: NOTHING }} />
      <SectionHeader title="FAB" />
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Fab icon="add" label="New chat" onPress={NOTHING} />
        <Fab icon="compose" label="New chat" extended onPress={NOTHING} />
      </View>
    </>
  );
}
