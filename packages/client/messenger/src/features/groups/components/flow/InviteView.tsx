import { ScrollView, View } from "react-native";
import { Avatar } from "../../../../ui/components/Avatar";
import { GlassCard } from "../../../../ui/components/GlassCard";
import { Icon } from "../../../../ui/components/Icon";
import { IconTile } from "../../../../ui/components/IconTile";
import { InfoButton } from "../../../../ui/components/InfoButton";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { Text } from "../../../../ui/components/Text";
import { FieldRow } from "../../../../ui/components/FieldRow";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { SuggestedContact } from "../../contacts";
import { StepFrame, StepHeading, useFrameInsets } from "./StepFrame";

export type InviteViewProps = {
  /**
   * The owner wants the invite link. It cannot exist before the Space does, so
   * the row says it will be ready then, and the Space screen shares it.
   */
  linkChosen: boolean;
  onLink: () => void;
  /** What is typed in the email field, and the addresses added so far. */
  email: string;
  onEmail: (email: string) => void;
  onAddEmail: () => void;
  emailError: string | undefined;
  emails: readonly string[];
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
  onBack: () => void;
};

const CONTACTS_CAPTION =
  "People you have chatted with recently on your linked chat apps. Don't see your contact?";
const CONTACTS_FOOTER =
  "People you invite get the invite link, ready to share once your Space is made.";
const CONTACTS_NOTE =
  "Only people you've messaged on WhatsApp, Instagram or Messenger appear here. You can also invite anyone by email or with the invite link.";

function countText(count: number): string {
  return count === 0 ? "No one invited" : `${String(count)} invited`;
}

function InviteLink(props: r<Pick<InviteViewProps, "linkChosen" | "onLink">>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <ListGroup inset="icon">
        <ListRow
          title="Share invite link"
          subtitle={
            props.linkChosen
              ? "Ready to share once your Space is made"
              : "Anyone with the link can ask to join"
          }
          leading={<IconTile icon="link" tone="tint" />}
          trailing={
            <Icon name={props.linkChosen ? "check" : "add"} color="tint" />
          }
          onPress={props.onLink}
        />
      </ListGroup>
    </View>
  );
}

function ByEmail(props: r<InviteViewProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        marginTop: theme.space.xl,
        marginHorizontal: theme.space.lg,
        gap: theme.space.md,
      }}
    >
      <ListGroup>
        <FieldRow
          stacked
          label="Invite by email"
          value={props.email}
          onChangeText={props.onEmail}
          placeholder="name@example.com"
          kind="email"
          icon="mail"
          submitKey="send"
          onSubmit={props.onAddEmail}
        />
      </ListGroup>
      {props.emailError !== undefined && (
        <View style={{ paddingHorizontal: theme.space.xs }}>
          <Text role="caption" color="error">
            {props.emailError}
          </Text>
        </View>
      )}
      {props.emails.length > 0 && (
        <ListGroup inset="icon">
          {props.emails.map((email: string) => (
            <ListRow
              key={email}
              title={email}
              leading={<IconTile icon="mail" tone="tint" />}
              trailing={
                <RowAction
                  label="Remove"
                  accessibilityLabel={`Remove ${email}`}
                  onPress={() => props.onRemoveEmail(email)}
                />
              }
            />
          ))}
        </ListGroup>
      )}
    </View>
  );
}

/** One suggested person, with the button that marks them invited, or takes the mark back. */
function ContactItem(
  props: r<{
    contact: SuggestedContact;
    invited: boolean;
    onToggle: (contact: r<SuggestedContact>) => void;
  }>,
) {
  const { contact } = props;
  return (
    <ListRow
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
      trailing={
        <RowAction
          label={props.invited ? "Invited" : "Invite"}
          accessibilityLabel={
            props.invited
              ? `Invited ${contact.name}. Tap to undo`
              : `Invite ${contact.name}`
          }
          onPress={() => props.onToggle(contact)}
        />
      }
    />
  );
}

function Suggested(props: r<InviteViewProps>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          justifyContent: "space-between",
        }}
      >
        <SectionHeader title="Suggested from your chats" />
        <View style={{ paddingBottom: theme.space.sm }}>
          <Text role="caption" color="labelSecondary">
            {countText(props.invitedCount)}
          </Text>
        </View>
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          marginBottom: theme.space.md,
          paddingHorizontal: theme.space.xs,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text role="caption" color="labelSecondary">
            {CONTACTS_CAPTION}
          </Text>
        </View>
        <InfoButton
          label="Why don't I see my contact?"
          expanded={props.noteOpen}
          onPress={props.onToggleNote}
        />
      </View>
      {props.noteOpen && (
        <GlassCard layout={{ marginBottom: theme.space.md }}>
          <Text role="callout">{CONTACTS_NOTE}</Text>
        </GlassCard>
      )}
      {props.contacts.length > 0 && (
        <ListGroup
          inset="app"
          {...(props.invited.size > 0 ? { footer: CONTACTS_FOOTER } : {})}
        >
          {props.contacts.map((contact: r<SuggestedContact>) => (
            <ContactItem
              key={contact.chatKey}
              contact={contact}
              invited={props.invited.has(contact.chatKey)}
              onToggle={props.onToggleContact}
            />
          ))}
        </ListGroup>
      )}
    </View>
  );
}

/**
 * Step 3: who to invite. The invite link and an address are two ways in for
 * anyone; below them, people from the user's recent chats. Skip in the top
 * bar and Continue both go on to the subscription.
 */
export function InviteView(props: r<InviteViewProps>) {
  const theme = useTheme();
  const inset = useFrameInsets();
  return (
    <StepFrame
      title="Invite Members"
      leading={{ label: "Back", icon: "back", onPress: props.onBack }}
      trailing={{
        label: "Skip",
        text: "Skip",
        glass: true,
        onPress: props.onSkip,
      }}
      primary={{ label: "Continue", onPress: props.onContinue }}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingTop: inset.top,
          paddingBottom: inset.bottom,
        }}
      >
        <StepHeading title="Invite Members" step="invite" />
        <View style={{ height: theme.space.xl }} />
        <InviteLink linkChosen={props.linkChosen} onLink={props.onLink} />
        <ByEmail {...props} />
        <Suggested {...props} />
      </ScrollView>
    </StepFrame>
  );
}
