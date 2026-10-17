import { IconTile } from "../../../../ui/components/IconTile";
import type { IssuedInvitation } from "../../space-creation";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

type IssuedInvitationsViewProps = {
  invitations: readonly r<IssuedInvitation>[];
  onShare: (invitation: r<IssuedInvitation>) => void;
};

/** The codes of the invitations made with the Space, for the owner to send on. */
export function IssuedInvitationsView(props: r<IssuedInvitationsViewProps>) {
  if (props.invitations.length === 0) return null;
  return (
    <FormSection
      title="Invitation codes"
      footer="Send each code to the person it is for. They enter it under Join a Space in Settings. The codes are shown once."
    >
      {props.invitations.map((invitation: r<IssuedInvitation>) => (
        <FormRow
          key={invitation.email}
          title={invitation.email}
          value="Share code"
          leading={<IconTile icon="mail" tone="tint" />}
          accessibilityLabel={`Share the code for ${invitation.email}`}
          onPress={() => props.onShare(invitation)}
        />
      ))}
    </FormSection>
  );
}
