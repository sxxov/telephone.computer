import { Avatar } from "../../../ui/components/Avatar";
import { PlainRow } from "../../../ui/components/PlainRow";
import type { Segment } from "../../../ui/theme/expressive";
import { useListSurface } from "../../../ui/theme/surface";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ChatListRow } from "../../chats/merge";
import { chatTitle } from "../forward-search";

/** A chat's avatar in the list of chats to forward to: M3's 40 dp leading avatar. */
const AVATAR = 40;

/**
 * One chat the message can go to: its avatar and name, a row of the plain
 * list with its own press feedback. iOS: a full-width row with its divider.
 * Android: a segment of one M3 Expressive list group (`366010c9`: the rows no
 * longer float apart on the page), a group chat's avatar in the 4-sided
 * cookie, a person's a circle.
 */
export function ChatChoice(
  props: r<{
    row: ChatListRow;
    disabled: boolean;
    onPick: () => void;
    /** Where the row sits in the list's group; Android draws it as that segment. */
    segment: Segment;
  }>,
) {
  const { summary } = props.row;
  const title = chatTitle(props.row);
  // Android: the badge's ring and a shaped photo's corners are the segment's colour.
  const android = useTheme().platform === "android";
  const ring = useListSurface().look === "grouped" ? "cardGrouped" : "card";
  return (
    <PlainRow
      title={title}
      prominent
      divider="app"
      segment={props.segment}
      leading={
        <Avatar
          name={title}
          seed={summary.chatKey}
          size={AVATAR}
          network={summary.network}
          shape={{ role: summary.kind === "group" ? "group" : "person" }}
          {...(android ? { ring } : {})}
        />
      }
      disabled={props.disabled}
      accessibilityLabel={`Forward to ${title}`}
      onPress={props.onPick}
    />
  );
}
