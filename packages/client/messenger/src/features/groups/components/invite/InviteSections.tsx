import { useState } from "react";
import {
  AddressField,
  Callout,
  FormBlock,
  FormRow,
  FormSection,
} from "../../../../ui";

/** One address on the list: an address to invite once the Space is made, or an invite the Space sent. */
export type InviteAddress = { key: string; email: string; removing: boolean };

export type InviteSectionsProps = {
  addresses: readonly r<InviteAddress>[];
  /** Adds the typed address; the answer says whether it was taken, and the field empties when it was. */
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
  "Anyone with the link can join until it expires. Send it in any app.";

/**
 * The address field joined to its removable list of addresses (R3-53), the field keeping what is typed. The group
 * has no heading of its own: the field is labelled "Email", so a heading would only say it twice and set the page's
 * first block lower than every other flow page's (AD0 round-1 note on Invite's first-block gap).
 */
function Addresses(props: r<InviteSectionsProps>) {
  const [typed, setTyped] = useState("");
  const add = () => {
    if (typed.trim() !== "" && props.onAdd(typed)) setTyped("");
  };
  return (
    <FormSection footer={props.footer} fields>
      <AddressField
        label="Email"
        kind="email"
        placeholder="name@example.com"
        value={typed}
        onChange={setTyped}
        addLabel="Add address"
        onAdd={add}
        busy={props.adding}
        entries={props.addresses
          .filter((address: r<InviteAddress>) => !address.removing)
          .map((address: r<InviteAddress>) => ({
            key: address.key,
            label: address.email,
          }))}
        onRemove={(key: string) => {
          const address = props.addresses.find(
            (item: r<InviteAddress>) => item.key === key,
          );
          if (address !== undefined) props.onRemove(address);
        }}
        {...(props.emailError === undefined ? {} : { error: props.emailError })}
      />
    </FormSection>
  );
}

/**
 * The invite page's content, the same in the new Space flow and on a Space
 * (C137), the same structure on both platforms (R-12): the address field
 * with its add action joined to the removable list of addresses, then the
 * invite link as a row of the kit's sizes (R3-52), which opens the system
 * share sheet, with what the last add, remove or link failed with under it
 * (and Upgrade, when the plan has no seat left).
 */
export function InviteSections(props: r<InviteSectionsProps>) {
  const { onUpgrade } = props;
  return (
    <>
      <Addresses {...props} />
      <FormSection footer={LINK_NOTE}>
        <FormRow
          title="Share invite link"
          leading={{ kind: "icon", icon: "share" }}
          busy={props.linkBusy}
          disabled={props.linkBusy}
          onPress={props.onShareLink}
        />
      </FormSection>
      {props.status !== "" && (
        <FormBlock>
          <Callout
            tone="destructive"
            body={props.status}
            {...(onUpgrade === null
              ? {}
              : { action: { label: "Upgrade", onPress: onUpgrade } })}
          />
        </FormBlock>
      )}
    </>
  );
}
