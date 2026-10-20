import { chatTitle } from "../../../../lib/names";
import { Avatar } from "../../../../ui/components/Avatar";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import { chatSubtitle } from "../../chooser";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { FormToggle } from "../../../../ui/form/FormToggle";
import { showMore } from "../../../../lib/copy";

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
  /** The chats on the phone that fit the search, a window of them. */
  rows: readonly r<ChatListRow>[];
  isSelected: (chatKey: string) => boolean;
  onToggle: (row: r<ChatListRow>) => void;
  /** What the section says when no chat fits: still reading, no match, or no chats. */
  empty: string;
  /** More of the chats than the window shows: the way to show the next page. */
  more: (() => void) | null;
};

const FOOTER =
  "Members see memories from the shared chats, never the messages.";

/**
 * The chats a Space shares, in a section of their own: Select All as a switch,
 * then the chats on this phone, each with the platform's selection mark (a
 * check on iOS, a checkbox on Android). Only a window of a long list is drawn:
 * on iOS the last row asks for the next page as it scrolls into view, on
 * Android a "Show more chats" row does.
 */
export function SharedChatsView(props: r<SharedChatsViewProps>) {
  const ios = useTheme().platform === "ios";
  const last = props.rows.length - 1;
  return (
    <FormSection title="Shared chats" footer={`${FOOTER} ${props.caption}`}>
      <FormToggle
        label="Select all chats"
        subtitle="Includes chats you link later"
        value={props.all}
        disabled={props.locked}
        onValueChange={props.onToggleAll}
      />
      {props.rows.map((row: r<ChatListRow>, index: number) => (
        <FormRow
          key={`${row.summary.network}:${row.chatKey}`}
          title={chatTitle(row.summary)}
          subtitle={chatSubtitle(row)}
          leading={
            <Avatar
              name={chatTitle(row.summary)}
              seed={row.chatKey}
              size={40}
              network={row.summary.network}
              {...(ios ? {} : { ring: "cardGrouped" as const })}
            />
          }
          selected={props.isSelected(row.chatKey)}
          disabled={props.locked}
          onPress={() => props.onToggle(row)}
          {...(ios && index === last && props.more !== null
            ? { onAppear: props.more }
            : {})}
        />
      ))}
      {props.rows.length === 0 && <FormRow title={props.empty} />}
      {!ios && props.more !== null && (
        <FormRow tone="tint" title={showMore("chats")} onPress={props.more} />
      )}
      {props.status !== "" && (
        <FormRow title={props.status} tone="destructive" />
      )}
    </FormSection>
  );
}
