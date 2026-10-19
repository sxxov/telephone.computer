import { IconTile } from "../../../../ui/components/IconTile";
import { useTheme } from "../../../../ui/theme/useTheme";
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

/** The addresses' rows, each with its remove button. */
function addressRows(props: r<InviteSectionsProps>) {
  return props.addresses.map((address: r<InviteAddress>) => (
    <AddressRow
      key={address.key}
      email={address.email}
      busy={address.removing}
      onRemove={() => props.onRemove(address)}
    />
  ));
}

function EmailField(props: r<InviteSectionsProps>) {
  return (
    <EmailAddField
      onAdd={props.onAdd}
      error={props.emailError}
      busy={props.adding}
    />
  );
}

/** iOS: the field and the addresses as one section of the form, with when they go out under it. */
function IosAddresses(props: r<InviteSectionsProps>) {
  return (
    <FormSection title="Invite by email" footer={props.footer}>
      <EmailField {...props} />
      {addressRows(props)}
    </FormSection>
  );
}

/**
 * Android: Material's outlined field on the page (a section of `fields`, no
 * card around it), then the addresses as an M3 Expressive list group under
 * it, with when they go out under the last group.
 */
function AndroidAddresses(props: r<InviteSectionsProps>) {
  const listed = props.addresses.length > 0;
  return (
    <>
      <FormSection
        title="Invite by email"
        fields
        {...(listed ? {} : { footer: props.footer })}
      >
        <EmailField {...props} />
      </FormSection>
      {listed && (
        <FormSection footer={props.footer}>{addressRows(props)}</FormSection>
      )}
    </>
  );
}

/**
 * The invite page's content, the same in the new Space flow and on a Space (C137): an address field with its add
 * button over the removable list of addresses, then the invite link, which opens the system share sheet.
 */
export function InviteSections(props: r<InviteSectionsProps>) {
  const android = useTheme().platform === "android";
  return (
    <>
      {android ? <AndroidAddresses {...props} /> : <IosAddresses {...props} />}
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
