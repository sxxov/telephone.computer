import type { ChatSpace } from "../chat-settings/space";

/**
 * The group a chat's suggestions and replyable targets belong to: the Space
 * the chat is assigned to, and none while that is unknown or the chat is in no
 * Space. Suggestions are group-owned, so this comes from the chat's own
 * assignment and never from the tab or route the chat was opened from.
 */
export function suggestionGroupOf(space: r<ChatSpace>): string | null {
  return space.kind === "in" ? space.groupId : null;
}
