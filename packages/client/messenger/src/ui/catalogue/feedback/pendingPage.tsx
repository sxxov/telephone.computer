import { useEffect, useState } from "react";
import {
  Button,
  ChipBar,
  ChoiceCard,
  FormRow,
  FormScreen,
  FormSection,
  ProfileHeader,
  Stack,
} from "../../index";
import { Bleed, NOTHING, OnGroupedPage, Variant, Variants } from "../Demo";

const SPACES = [
  { key: "all", label: "All", count: 12 },
  { key: "work", label: "Work", icon: "work", count: "pending" },
  { key: "family", label: "Family", icon: "home", count: "pending" },
] as const;

/** How long the demos below wait before their late parts arrive: long enough to see the placeholder, one arrival per opening. */
const ARRIVES_AFTER_MS = 2500;

/** False until the late part "arrives", `ARRIVES_AFTER_MS` after the page opens; then true for good. */
function useArrived(): boolean {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), ARRIVES_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return arrived;
}

/**
 * The rows' slots while the phone does not have the answer yet (C146), each beside the same part settled: the late
 * part is ink in its own slot at its final size, the rest is real, and the part that arrives replaces the ink in place.
 */
export function PendingRowsPage() {
  const arrived = useArrived();
  return (
    <FormScreen>
      <PendingRows />
      <FormSection title="Arriving 2.5 s after the page opens: the late part replaces its ink in place">
        <FormRow
          title="Muted chats"
          {...(arrived
            ? { subtitle: "3 chats muted" }
            : { subtitlePending: true })}
          leading={{ kind: "icon", icon: "person" }}
        />
        <FormRow
          title="Memories"
          trailing={
            arrived
              ? { kind: "value", value: "12", chevron: true }
              : { kind: "pending", chars: 2, chevron: true }
          }
          onPress={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}

/**
 * The controls' slots: a pill's count, a button's label, a card's action, a profile's subtitle and photo, each beside the
 * same part settled, under the page's one shimmer.
 */
export function PendingSlotsPage() {
  const arrived = useArrived();
  return (
    <Variants>
      <Variant name="Arriving 2.5 s after the page opens: a pill's count and a button's label replace their ink in place">
        <Stack gap="item">
          <Bleed>
            <ChipBar
              items={[
                { key: "all", label: "All", count: 12 },
                {
                  key: "work",
                  label: "Work",
                  icon: "work",
                  count: arrived ? 3 : "pending",
                },
              ]}
              selected="all"
              onChange={NOTHING}
              accessibilityLabel="Spaces"
            />
          </Bleed>
          <Button
            label="Upgrade to Team"
            onPress={NOTHING}
            pending={!arrived}
          />
        </Stack>
      </Variant>
      <Variant name="The pill bar: its room held, the pills known at once, the Spaces' counts still on their way">
        <Bleed>
          <ChipBar
            items={SPACES}
            selected="all"
            onChange={NOTHING}
            add={{ label: "New Space", onPress: NOTHING }}
            accessibilityLabel="Spaces"
          />
        </Bleed>
      </Variant>
      <Variant name="Buttons while their state is read, over the same buttons settled">
        <Stack gap="item">
          <Button label="Upgrade to Team" onPress={NOTHING} pending />
          <Button label="Upgrade to Team" onPress={NOTHING} />
          <Button
            label="Subscribe"
            onPress={NOTHING}
            emphasis="primary"
            pending
          />
          <Button label="Subscribe" onPress={NOTHING} emphasis="primary" />
        </Stack>
      </Variant>
      <Variant name="A plan card whose action is still read">
        <OnGroupedPage>
          <ChoiceCard
            icon="people"
            title="Team"
            price="RM 99.90 a month"
            bullets={["Up to 10 members"]}
            action={{ label: "Upgrade to Team", onPress: NOTHING }}
            actionPending
          />
        </OnGroupedPage>
      </Variant>
      <Variant name="A profile whose subtitle and photo are still read">
        <ProfileHeader
          name="Falcon team"
          subtitlePending
          photoPending
          kind="group"
        />
      </Variant>
    </Variants>
  );
}

/** A native row's late subtitle, value and choice mark, each over its settled twin. */
function PendingRows() {
  return (
    <>
      <FormSection title="A row's subtitle and value">
        <FormRow
          title="Muted chats"
          subtitlePending
          leading={{ kind: "icon", icon: "person" }}
        />
        <FormRow
          title="Muted chats"
          subtitle="3 chats muted"
          leading={{ kind: "icon", icon: "person" }}
        />
        <FormRow
          title="Memories"
          trailing={{ kind: "pending", chars: 2, chevron: true }}
          onPress={NOTHING}
        />
        <FormRow
          title="Memories"
          trailing={{ kind: "value", value: "12", chevron: true }}
          onPress={NOTHING}
        />
      </FormSection>
      <FormSection title="A choice still being read">
        <FormRow
          title="Project Falcon"
          leading={{
            kind: "avatar",
            name: "Project Falcon",
            photoPending: true,
          }}
          selection={{ kind: "multi", selected: false, pending: true }}
          onPress={NOTHING}
        />
        <FormRow
          title="Lunch plans"
          leading={{ kind: "avatar", name: "Lunch plans" }}
          selection={{ kind: "multi", selected: true }}
          onPress={NOTHING}
        />
      </FormSection>
    </>
  );
}
