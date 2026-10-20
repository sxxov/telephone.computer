import { useState } from "react";
import { FormField } from "../../form/FormField";
import { FormProgress } from "../../form/FormProgress";
import { FormScreen } from "../../form/FormScreen";
import { FormSection } from "../../form/FormSection";
import { FormTextField } from "../../form/FormTextField";
import { NOTHING } from "../Demo";

const LONG_NOTE =
  "Ben said the client moved the review to Friday, so the slides are due Thursday and the rest of the schedule slides a day with them.";

export function FormFieldPage() {
  return (
    <FormScreen>
      <FormSection title="Fields in a row" fields>
        <FormField
          label="Name"
          placeholder="Your name"
          initial=""
          onChange={NOTHING}
        />
        <FormField
          label="Name"
          initial="Aisha Rahman"
          maxLength={40}
          onChange={NOTHING}
        />
        <FormField
          label="Email"
          placeholder="name@example.com"
          initial=""
          kind="email"
          onChange={NOTHING}
          onSubmit={NOTHING}
        />
        <FormField
          label="Disabled"
          initial="Cannot change"
          disabled
          onChange={NOTHING}
        />
        <FormField
          label="A label for a field whose name needs two lines of room"
          placeholder={LONG_NOTE}
          initial=""
          onChange={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}

export function FormTextFieldPage() {
  const [name, setName] = useState("Falcon team");
  const [phone, setPhone] = useState("12 345 678");
  return (
    <FormScreen>
      <FormSection title="Kinds" fields>
        <FormTextField
          label="Space name"
          placeholder="e.g. Family"
          value={name}
          onChange={setName}
          kind="name"
          maxLength={40}
        />
        <FormTextField
          label="Phone number"
          placeholder="12 345 6789"
          value={phone}
          onChange={setPhone}
          kind="phone"
        />
        <FormTextField
          label="Empty, with a placeholder"
          placeholder="e.g. Family"
          value=""
          onChange={NOTHING}
          kind="name"
        />
      </FormSection>
      <FormSection title="States" fields>
        <FormTextField
          label="With supporting text"
          value="Falcon"
          onChange={NOTHING}
          kind="name"
          supporting="Shown to everyone in the Space."
        />
        <FormTextField
          label="With an error"
          value="F"
          onChange={NOTHING}
          kind="name"
          error
          supporting="Use at least two letters."
        />
        <FormTextField
          label="Disabled"
          value="Cannot change"
          onChange={NOTHING}
          kind="name"
          disabled
        />
        <FormTextField
          label="Long value"
          value={LONG_NOTE}
          onChange={NOTHING}
          kind="name"
        />
      </FormSection>
    </FormScreen>
  );
}

export function FormProgressPage() {
  return (
    <FormScreen>
      <FormSection title="Progress">
        <FormProgress title="Reading chats" fraction={null} />
        <FormProgress title="1,240 of 18,000 messages read" fraction={0.07} />
        <FormProgress
          title="12,000 of 18,000 messages read"
          fraction={0.67}
          note="12 messages could not be read"
        />
        <FormProgress title="All 18,000 messages read" fraction={1} />
        <FormProgress
          title="A long title that says what the bar measures across two lines of text"
          fraction={0.4}
          note={LONG_NOTE}
        />
      </FormSection>
    </FormScreen>
  );
}
