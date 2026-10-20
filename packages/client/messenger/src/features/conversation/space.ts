import { chatSpaceOf, type SpaceReads } from "../chat-settings/space";
import type { GroupItem } from "../groups/requests";

/** What decides a chat's group: its key, the active Spaces with their selections as read, and the tab it was opened from. */
type GroupInput = {
  chatKey: string;
  spaces: readonly GroupItem[];
  reads: SpaceReads;
  spacesPending: boolean;
  /** The Space tab the chat was opened from; null from All Chats. */
  tab: string | null;
};

/**
 * The group a chat's suggestions and replyable targets belong to: the Space
 * the chat is assigned to, and none while that is unknown or the chat is in no
 * Space. Suggestions are group-owned, so this comes from the chat's own
 * assignment, not from the tab it was opened from. The one use of the tab is
 * a Space whose chat list is longer than the lookup reads
 * (`SPACE_SELECTION_PAGES_MAX` pages): a chat it did not reach may still be in
 * it, so a chat opened from that Space's own tab takes that Space.
 */
export function suggestionGroupOf(input: r<GroupInput>): string | null {
  const { chatKey, spaces, reads, spacesPending, tab } = input;
  const space = chatSpaceOf(chatKey, spaces, reads, spacesPending);
  if (space.kind === "in") return space.groupId;
  if (space.kind === "loading" || tab === null) return null;
  const selection =
    reads.selections[
      spaces.findIndex((group: r<GroupItem>) => group.groupId === tab)
    ];
  return selection !== undefined && selection !== null && !selection.complete
    ? tab
    : null;
}
