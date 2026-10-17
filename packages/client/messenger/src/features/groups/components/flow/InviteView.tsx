import { Avatar } from "../../../../ui/components/Avatar";
import { IconTile } from "../../../../ui/components/IconTile";
import type { SuggestedContact } from "../../contacts";
import { FormField } from "../../../../ui/form/FormField";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { StepFrame, StepProgressSection, useFrameBottom } from "./StepFrame";

export type InviteViewProps = {
  /**
   * The owner wants the invite link. It cannot exist before the Space does, so
   * the row says it will be ready then, and the Space screen shares it.
   */
  linkChosen: boolean;
  onLink: () => void;
  /** The addresses added so far, and the answer to the last one ("" when it was added). */
  emails: readonly string[];
  emailError: string | undefined;
  /** Changes whenever an address was added, so the field starts empty again. */
  emailResetKey: number;
  /** The text typed in the field when the action key adds it. */
  onAddEmail: (typed: string) => void;
  onRemoveEmail: (email: string) => void;
  contacts: readonly r<SuggestedContact>[];
  /** The chat keys of the suggested people marked invited. */
  invited: ReadonlySet<string>;
  onToggleContact: (contact: r<SuggestedContact>) => void;
  /** How many people are invited, by link, address or suggestion. */
  invitedCount: number;
  /** The note about who appears under Suggested is open. */
  noteOpen: boolean;
  onToggleNote: () => void;
  onSkip: () => void;
  onContinue: () => void;
};

const CONTACTS_CAPTION =
  "People you have chatted with recently on your linked chat apps.";
const CONTACTS_FOOTER =
  "People you invite get the invite link, ready to share once your Space is made.";
const CONTACTS_NOTE =
  "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link.";

function countText(count: number): string {
  return count === 0 ? "No one invited" : `${String(count)} invited`;
}

/** What sits under the suggested people: how many are invited, what they get, and who appears. */
function suggestedFooter(props: r<InviteViewProps>): string {
  const invited = props.invited.size > 0 ? ` ${CONTACTS_FOOTER}` : "";
  return `${countText(props.invitedCount)}. ${CONTACTS_CAPTION}${invited}`;
}

function ContactRow(
  props: r<{
    contact: SuggestedContact;
    invited: boolean;
    onToggle: (contact: r<SuggestedContact>) => void;
  }>,
) {
  const { contact } = props;
  return (
    <FormRow
      title={contact.name}
      subtitle={contact.source}
      leading={
        <Avatar
          name={contact.name}
          seed={contact.chatKey}
          size={40}
          network={contact.network}
        />
      }
      selected={props.invited}
      accessibilityLabel={
        props.invited
          ? `Invited ${contact.name}. Tap to undo`
          : `Invite ${contact.name}`
      }
      onPress={() => props.onToggle(contact)}
    />
  );
}

/**
 * Step 3, a native form under the bar's large title: the invite link and an
 * address are two ways in for anyone; below them, people from the user's
 * recent chats. Skip is a bar button and Continue the bottom action; both go
 * on to the subscription.
 */
export function InviteView(props: r<InviteViewProps>) {
  const bottom = useFrameBottom();
  return (
    <StepFrame
      trailing={{ label: "Skip", onPress: props.onSkip }}
      primary={{ label: "Continue", onPress: props.onContinue }}
    >
      <FormScreen bottomInset={bottom}>
        <StepProgressSection step="invite" />
        <FormSection>
          <FormRow
            title="Share invite link"
            subtitle={
              props.linkChosen
                ? "Ready to share once your Space is made"
                : "Anyone with the link can ask to join"
            }
            leading={<IconTile icon="link" tone="tint" />}
            selected={props.linkChosen}
            onPress={props.onLink}
          />
        </FormSection>
        <FormSection title="Invite by email">
          <FormField
            label="Email"
            placeholder="name@example.com"
            initial=""
            kind="email"
            onChange={() => undefined}
            onSubmit={props.onAddEmail}
            resetKey={props.emailResetKey}
          />
          {props.emailError !== undefined && (
            <FormRow title={props.emailError} tone="destructive" />
          )}
          {props.emails.map((email: string) => (
            <FormRow
              key={email}
              title={email}
              value="Remove"
              leading={<IconTile icon="mail" tone="tint" />}
              accessibilityLabel={`Remove ${email}`}
              onPress={() => props.onRemoveEmail(email)}
            />
          ))}
        </FormSection>
        <FormSection
          title="Suggested from your chats"
          footer={suggestedFooter(props)}
        >
          {props.contacts.map((contact: r<SuggestedContact>) => (
            <ContactRow
              key={contact.chatKey}
              contact={contact}
              invited={props.invited.has(contact.chatKey)}
              onToggle={props.onToggleContact}
            />
          ))}
          <FormRow
            tone="tint"
            title="Don't see your contact?"
            onPress={props.onToggleNote}
          />
          {props.noteOpen && <FormRow title={CONTACTS_NOTE} />}
        </FormSection>
      </FormScreen>
    </StepFrame>
  );
}
