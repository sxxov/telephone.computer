import { useState } from "react";
import { Avatar } from "../../components/Avatar";
import { IconTile } from "../../components/IconTile";
import { FormChoiceRow } from "../../form/FormChoiceRow";
import { FormNavRow } from "../../form/FormNavRow";
import { FormRow } from "../../form/FormRow";
import { FormScreen } from "../../form/FormScreen";
import { FormSection } from "../../form/FormSection";
import { FormToggle } from "../../form/FormToggle";
import { NOTHING } from "../Demo";

const LONG_TITLE =
  "Office Q4 launch planning committee and the sub-teams that report to it";
const LONG_NOTE =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them.";

export function FormRowPage() {
  return (
    <FormScreen>
      <FormSection
        title="Content"
        footer="A footer says what the rows above do."
      >
        <FormRow title="Title only" />
        <FormRow title="Title and subtitle" subtitle="Linked 4 October" />
        <FormRow title="Muted chats" value="12" />
        <FormRow title="Opens a page" chevron onPress={NOTHING} />
        <FormRow
          title="WhatsApp"
          subtitle="+60 12-345 6789"
          leading={<IconTile tone={{ network: "whatsapp" }} />}
          onPress={NOTHING}
        />
      </FormSection>
      <FormSection title="States">
        <FormRow title="Picked" selected onPress={NOTHING} />
        <FormRow title="Not picked" selected={false} onPress={NOTHING} />
        <FormRow
          tone="tint"
          title="Link a chat app"
          leading={<IconTile icon="add" tone="tint" />}
          onPress={NOTHING}
        />
        <FormRow tone="destructive" title="Delete account" onPress={NOTHING} />
        <FormRow title="Disabled" disabled onPress={NOTHING} />
        <FormRow title="Reading apps…" busy disabled onPress={NOTHING} />
      </FormSection>
      <FormSection title="A button at the end, and a swipe on iOS">
        <FormRow
          title="Pixel 8"
          subtitle="Added 4 Oct 2026"
          button={{ label: "Revoke", destructive: true, onPress: NOTHING }}
        />
        <FormRow
          title="Media cache"
          value="312 MB"
          button={{ label: "Clear", icon: "trash", onPress: NOTHING }}
        />
        <FormRow
          title="Disabled button"
          button={{ label: "Clear", disabled: true, onPress: NOTHING }}
        />
        <FormRow
          title="WhatsApp"
          subtitle="Swipe to unlink"
          swipe={[{ label: "Unlink", destructive: true, onPress: NOTHING }]}
          onPress={NOTHING}
        />
      </FormSection>
      <FormSection title="Long text">
        <FormRow
          title={LONG_TITLE}
          subtitle={LONG_NOTE}
          value="1,240,000"
          chevron
          leading={<Avatar name={LONG_TITLE} size={40} />}
          onPress={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}

export function FormNavRowPage() {
  return (
    <FormScreen>
      <FormSection title="Rows that open a page">
        <FormNavRow title="Notifications" onPress={NOTHING} />
        <FormNavRow
          title="Chat apps"
          subtitle="WhatsApp and Instagram"
          onPress={NOTHING}
        />
        <FormNavRow
          title="Muted chats"
          subtitle="2 chats"
          leading={<IconTile icon="mute" tone="tint" />}
          onPress={NOTHING}
        />
        <FormNavRow title="Link a chat app" tint onPress={NOTHING} />
        <FormNavRow
          title={LONG_TITLE}
          subtitle={LONG_NOTE}
          leading={<IconTile icon="people" tone="muted" />}
          onPress={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}

export function FormChoiceRowPage() {
  const [plan, setPlan] = useState("team");
  const rows = [
    { key: "personal", title: "Personal", subtitle: "1 member", value: "RM0" },
    {
      key: "team",
      title: "Team",
      subtitle: "Up to 10 members\n5,000 messages a month",
      value: "RM29.90",
    },
    {
      key: "company",
      title: "Company",
      subtitle: "Up to 50 members\n50,000 messages a month",
      value: "RM99.90",
    },
  ] as const;
  return (
    <FormScreen>
      <FormSection title="Choose a plan (tap to change)">
        {rows.map((row) => (
          <FormChoiceRow
            key={row.key}
            title={row.title}
            subtitle={row.subtitle}
            value={row.value}
            selected={plan === row.key}
            onPress={() => setPlan(row.key)}
            accessibilityLabel={`${row.title} plan, ${row.value}`}
          />
        ))}
      </FormSection>
      <FormSection title="Long text">
        <FormChoiceRow
          title={LONG_TITLE}
          subtitle={LONG_NOTE}
          value="RM1,299.90 a month"
          selected={false}
          onPress={NOTHING}
          accessibilityLabel="Long plan"
        />
      </FormSection>
    </FormScreen>
  );
}

export function FormTogglePage() {
  const [on, setOn] = useState(true);
  return (
    <FormScreen>
      <FormSection title="Switches">
        <FormToggle label="Show previews" value={on} onValueChange={setOn} />
        <FormToggle
          label="Show previews"
          subtitle="Notifications show who wrote and the start of the message."
          value={false}
          onValueChange={NOTHING}
        />
        <FormToggle
          label="Disabled, on"
          value
          disabled
          onValueChange={NOTHING}
        />
        <FormToggle
          label="Disabled, off"
          value={false}
          disabled
          onValueChange={NOTHING}
        />
        <FormToggle
          label="Show the sender and the start of the message in every notification, including on the lock screen"
          subtitle={LONG_NOTE}
          value
          onValueChange={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}
