import { useMemo, useState } from "react";
import {
  SUGGESTED_CHATS_SCANNED,
  SUGGESTED_CONTACTS_MAX,
} from "../../../limits";
import { useChatList, useLastSenders } from "../../chats/api";
import { useLinkedAccounts } from "../../connections/api";
import { InviteView } from "../components/flow/InviteView";
import { suggestedContacts } from "../contacts";
import { addEmail, invitedCount, removeEmail, toggleContact } from "../draft";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";

const EMAIL_ERRORS = {
  invalid: "Enter a valid email address.",
  duplicate: "That address is already on the list.",
} as const;

/** Step 3 of the new Space flow: who to invite. */
export function InviteMembersScreen() {
  const nav = useFlowNavigation("invite");
  const draft = useGroupDraft();
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const newest = useMemo(
    () => chats.rows.slice(0, SUGGESTED_CHATS_SCANNED),
    [chats.rows],
  );
  const senders = useLastSenders(newest);
  const contacts = useMemo(
    () => suggestedContacts(newest, senders, SUGGESTED_CONTACTS_MAX),
    [newest, senders],
  );
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [noteOpen, setNoteOpen] = useState(false);
  const add = () => {
    const entry = addEmail(draft, email);
    if (entry.kind !== "added") {
      setEmailError(EMAIL_ERRORS[entry.kind]);
      return;
    }
    updateDraft(() => entry.draft);
    setEmail("");
    setEmailError(undefined);
  };
  return (
    <InviteView
      linkCopied={draft.link}
      onLink={() => updateDraft((now) => ({ ...now, link: !now.link }))}
      email={email}
      onEmail={(typed: string) => {
        setEmail(typed);
        setEmailError(undefined);
      }}
      onAddEmail={add}
      emailError={emailError}
      emails={draft.emails}
      onRemoveEmail={(address: string) =>
        updateDraft((now) => removeEmail(now, address))
      }
      contacts={contacts}
      invited={draft.contacts}
      onToggleContact={(contact) =>
        updateDraft((now) => toggleContact(now, contact.chatKey))
      }
      invitedCount={invitedCount(draft)}
      noteOpen={noteOpen}
      onToggleNote={() => setNoteOpen((open: boolean) => !open)}
      onSkip={nav.next}
      onContinue={nav.next}
      onBack={nav.back}
    />
  );
}
