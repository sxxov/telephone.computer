import { chatTitle } from "../../../../lib/names";
import { PagedSection, type PagedSectionProps } from "../../../../ui";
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
};

const FOOTER =
  "Members see memories from the shared chats, never the messages.";

/**
 * The chats a Space shares, in a section of their own: Select All as a
 * switch, then the chats on this phone, each a multiple choice whose mark the
 * kit draws (iOS's leading round check, Android's checkbox; §0 R-5, R3-57),
 * read on a page at a time (`PagedSection`), with what the last change
 * failed with under them.
 */
export function SharedChatsView(props: r<SharedChatsViewProps>) {
  return (
    <PagedSection
      title="Shared chats"
      footer={`${FOOTER} ${props.caption}`}
      read={props.read}
      noun="chats"
      empty={props.empty}
      lead={{
        title: "Select all chats",
        subtitle: "Includes chats you link later",
        trailing: {
          kind: "switch",
          value: props.all,
          onChange: props.onToggleAll,
          disabled: props.locked,
        },
      }}
      {...(props.status === ""
        ? {}
        : { callout: { tone: "destructive", body: props.status } })}
      row={(row: r<ChatListRow>) => ({
        key: `${row.summary.network}:${row.chatKey}`,
        title: chatTitle(row.summary),
        subtitle: chatSubtitle(row),
        leading: {
          kind: "avatar",
          name: chatTitle(row.summary),
          seed: row.chatKey,
          badge: row.summary.network,
        },
        selection: { kind: "multi", selected: props.isSelected(row.chatKey) },
        disabled: props.locked,
        onPress: () => props.onToggle(row),
      })}
    />
  );
}
