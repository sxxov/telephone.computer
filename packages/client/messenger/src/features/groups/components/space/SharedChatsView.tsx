import { useRememberedShape } from "../../../last-known";
import { chatTitle } from "../../../../lib/names";
import { FormRow, PagedSection, type PagedSectionProps } from "../../../../ui";
import { useChatAvatar } from "../../../chats/avatar";
import type { ChatListRow } from "../../../chats/merge";
import { chatSubtitle } from "../../chooser";

export type SharedChatsViewProps = {
  /** What the selection means, or why it is not known: "3 chats shared." */
  caption: string;
  /** The answer to the last change, or "". */
  status: string;
  /** Select All is on: every chat, including chats linked later. */
  all: boolean;
  /** Owners and admins change the chats; a member only reads them, and nobody while a change runs. */
  locked: boolean;
  onToggleAll: (all: boolean) => void;
  /** The chats on the phone that fit the search, a window of them read on a page at a time. */
  read: PagedSectionProps<ChatListRow>["read"];
  isSelected: (chatKey: string) => boolean;
  onToggle: (row: r<ChatListRow>) => void;
  /** What the section says when no chat fits: no match, or no chats. */
  empty: string;
  /** The name this Space's shared chats' row count is kept under, so the next opening draws as many placeholders (C146). */
  remember: string;
};

/** One shared chat: its own avatar, as Chats draws it (AD5-7), and the mark of its choice. */
function SharedChatRow(
  props: r<{
    row: ChatListRow;
    selected: boolean;
    locked: boolean;
    onToggle: () => void;
  }>,
) {
  const { kind, ...avatar } = useChatAvatar(props.row);
  return (
    <FormRow
      title={chatTitle(props.row.summary)}
      subtitle={chatSubtitle(props.row)}
      leading={{
        kind: "avatar",
        ...avatar,
        ...(kind === "group" ? { group: true } : {}),
      }}
      selection={{ kind: "multi", selected: props.selected }}
      disabled={props.locked}
      onPress={props.onToggle}
    />
  );
}

/** What a shared chat's row will be while the chats are read: its avatar, its name and its line (OWN-6). */
const CHAT_ROWS = {
  leading: "avatar",
  subtitle: true,
  rows: 2,
  label: "Loading chats",
} as const;

const FOOTER =
  "Members see memories from the shared chats, never the messages.";

/**
 * The chats a Space shares, in a section of their own: Select All, then
 * the chats on this phone, each a multiple choice whose mark the kit draws,
 * Select All too, as Choose Chats has it (AD0-115) (iOS's leading round check, Android's checkbox; §0 R-5, R3-57),
 * read on a page at a time (`PagedSection`), with what the last change
 * failed with under them.
 */
export function SharedChatsView(props: r<SharedChatsViewProps>) {
  return (
    <PagedSection
      title="Shared chats"
      leadingColumn="avatar"
      footer={`${FOOTER} ${props.caption}`}
      read={props.read}
      skeleton={useRememberedShape(CHAT_ROWS, props.remember, props.read)}
      noun="chats"
      empty={props.empty}
      lead={{
        title: "Select all chats",
        subtitle: "Includes chats you link later",
        selection: { kind: "multi", selected: props.all },
        disabled: props.locked,
        onPress: () => props.onToggleAll(!props.all),
      }}
      {...(props.status === ""
        ? {}
        : { callout: { tone: "destructive", body: props.status } })}
      item={(row: r<ChatListRow>) => (
        <SharedChatRow
          key={`${row.summary.network}:${row.chatKey}`}
          row={row}
          selected={props.isSelected(row.chatKey)}
          locked={props.locked}
          onToggle={() => props.onToggle(row)}
        />
      )}
    />
  );
}
