import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { AddressRow } from "./AddressRow";
import { EmailAddField } from "./EmailAddField";

/** One address on the list: an address to invite once the Space is made, or an invite the Space sent. */
export type InviteAddress = { key: string; email: string; removing: boolean };

export type InviteSectionsProps = {
  addresses: readonly r<InviteAddress>[];
  onAdd: (typed: string) => boolean;
  onRemove: (address: r<InviteAddress>) => void;
  /** What was wrong with the last address, in words, or undefined. */
  emailError: string | undefined;
  /** Adding is being sent (on a Space, where an address is invited at once). */
  adding: boolean;
  /** When the invites go out, under the list: when the Space is made, or now. */
  footer: string;
  /** Opens the system share sheet with the invite link. */
  onShareLink: () => void;
  /** The link is being made before the sheet opens. */
  linkBusy: boolean;
  /** What went wrong with the last add, remove or link, in words, or "". */
  status: string;
  /** Upgrade, for the owner of a Space whose plan has no seat left (C134); null otherwise. */
  onUpgrade: (() => void) | null;
};

const LINK_NOTE =
  "Anyone with the link can join until it expires. Send it in any app.";

/**
 * The invite page's content, the same in the new Space flow and on a Space (C137): an address field with its add
 * button over the removable list of addresses, then the invite link, which opens the system share sheet.
 */
export function InviteSections(props: r<InviteSectionsProps>) {
  return (
    <>
      <FormSection title="Invite by email" footer={props.footer}>
        <EmailAddField
          onAdd={props.onAdd}
          error={props.emailError}
          busy={props.adding}
        />
        {props.addresses.map((address: r<InviteAddress>) => (
          <AddressRow
            key={address.key}
            email={address.email}
            busy={address.removing}
            onRemove={() => props.onRemove(address)}
          />
        ))}
      </FormSection>
      <FormSection footer={LINK_NOTE}>
        <FormRow
          tone="tint"
          title="Share invite link"
          leading={<IconTile icon="share" tone="tint" />}
          busy={props.linkBusy}
          disabled={props.linkBusy}
          onPress={props.onShareLink}
        />
      </FormSection>
      {(props.status !== "" || props.onUpgrade !== null) && (
        <FormSection>
          {props.status !== "" && (
            <FormRow title={props.status} tone="destructive" />
          )}
          {props.onUpgrade !== null && (
            <FormRow
              tone="tint"
              title="Upgrade"
              chevron
              onPress={props.onUpgrade}
            />
          )}
        </FormSection>
      )}
    </>
  );
}
