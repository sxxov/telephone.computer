import { FormRow, FormSection } from "../../index";
import { NOTHING } from "../Demo";

/**
 * Two groups of the native form row page that settle a row's own parts: a caption takes the whole column when nothing is
 * on its right, and a status row (up to date) takes a symbol of its own, never the selection's filled check-circle (T15).
 */
export function CaptionRows() {
  return (
    <>
      <FormSection
        title="Captions"
        footer="With nothing on its right a row's caption takes the whole column and breaks only where it must."
      >
        <FormRow
          title="Group permissions"
          subtitle="Every member can edit this group's info."
          leading={{ kind: "tile", icon: "settings" }}
        />
        <FormRow
          title="Encryption"
          subtitle="Messages are end-to-end encrypted on this chat."
          leading={{ kind: "tile", icon: "lock" }}
          trailing={{ kind: "chevron" }}
          onPress={NOTHING}
        />
      </FormSection>
      <FormSection
        title="Status and selection"
        footer="A status row takes a symbol of its own (up to date: a cloud with a check); the filled check-circle is the selection's."
      >
        <FormRow
          title="Up to date"
          subtitle="12,300 of 50,000 messages are left this month."
          leading={{ kind: "tile", icon: "synced" }}
        />
        <FormRow
          title="Project Falcon"
          leading={{ kind: "avatar", name: "Project Falcon" }}
          selection={{ kind: "multi", selected: true }}
          onPress={NOTHING}
        />
      </FormSection>
    </>
  );
}
