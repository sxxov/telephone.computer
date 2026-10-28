import { GALLERY_STRIP, STARRED_COUNT_PAGE } from "../../limits";
import { useChatFeatureRead } from "../chats/chat-features";
import type { ConversationTarget } from "../conversation/api";
import { useFirstPaint } from "../conversation/first-paint";
import { useChatMembers, useGallery, useStarred } from "./api";
import { galleryCounts } from "./gallery";
import { memberTotal } from "./members";
import { starredCount } from "./starred";

/**
 * Whether the chat settings can draw their phone-decided sections together (C146, T13): Media, Starred, the source's
 * settings and Privacy rows, Members and Leave are decided by reads of the phone's own database and the connector
 * runtime (milliseconds each; a group's member names included), so they are drawn in one frame, none arriving above another and moving it. The profile,
 * which the chat list already holds, is there from the first frame. A read that does not answer within the first-paint
 * budget lets the page draw what it has. The server's reads (the Memories count, the Space) are not waited for: the
 * Memories row has its value slot, and the Space comes from the last-known cache. The same queries the sections
 * themselves read, so nothing is read twice.
 */
export function useSettingsReady(target: r<ConversationTarget>): boolean {
  const gallery = useGallery(target, "media", GALLERY_STRIP);
  const starred = useStarred(target, STARRED_COUNT_PAGE);
  const features = useChatFeatureRead(
    target.connection,
    target.chatKey,
    target.chat?.ref ?? null,
  );
  const members = useChatMembers(target);
  return useFirstPaint(true, [
    galleryCounts(gallery.pages) !== null,
    starredCount(starred.pages) !== null,
    features !== null,
    target.group !== true || memberTotal(members.members.pages) !== null,
    // A group's members draw with their names, never their raw ids (the names are the phone's own read).
    !members.profilesPending,
  ]);
}
