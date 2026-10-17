import { IconTile } from "../../../ui/components/IconTile";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { useDeviceSecurity } from "../api";
import { passcodeNotice } from "../notice";

/**
 * Warns while the phone has no passcode, before chats are brought onto it;
 * renders nothing otherwise. It is a section of the native form it sits in.
 */
export function PasscodeNotice() {
  const notice = passcodeNotice(useDeviceSecurity().data);
  if (notice === null) return null;
  return (
    <FormSection>
      <FormRow
        leading={<IconTile icon="warning" tone="destructive" />}
        title="This phone has no passcode"
        subtitle={notice}
      />
    </FormSection>
  );
}
