import {
  CHAT_SETTINGS_WAIT_MS,
  GALLERY_STRIP,
  STARRED_COUNT_PAGE,
} from "../../limits";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useWaitedPast } from "../../useWaitedPast";
import { useChatFeatureRead } from "../chats/chat-features";
import type { ConversationTarget } from "../conversation/api";
import { usePaidAccount } from "../groups/api";
import { useChatMembers, useChatSpace, useGallery, useStarred } from "./api";
import { galleryCounts } from "./gallery";
import { memoryKeys } from "../memories/queries";
import { chatMemoryCountQuery } from "./memory-count";
import { memberTotal } from "./members";
import { settingsKnown } from "./known";
import { starredCount } from "./starred";

/**
 * Whether the chat settings can draw their sections (OWN-6, T13): each of them is there or not, and as tall as it will
 * be, once these reads have answered. Until then the page is its profile (from the chat list's own data) over a
 * region of unknown shape, a loader; the sections arrive together, and none arrives above another and moves it. The
 * same queries the sections themselves read, so nothing is read twice. A read that does not answer in time
 * (`CHAT_SETTINGS_WAIT_MS`) lets the page draw what it has.
 */
export function useSettingsReady(target: r<ConversationTarget>): boolean {
  const paid = usePaidAccount();
  const gallery = useGallery(target, "media", GALLERY_STRIP);
  const starred = useStarred(target, STARRED_COUNT_PAGE);
  const features = useChatFeatureRead(
    target.connection,
    target.chatKey,
    target.chat?.ref ?? null,
  );
  const members = useChatMembers(target);
  const space = useChatSpace(paid, target.chatKey);
  // The memory count's own query (without an account there is none to read).
  const counted =
    paid.kind === "ready"
      ? chatMemoryCountQuery(
          paid.account.api.client,
          paid.account.userId,
          target.chatKey,
        )
      : null;
  const memories = useQuery({
    queryKey: counted?.queryKey ?? [
      ...memoryKeys.all(""),
      "count",
      target.chatKey,
    ],
    queryFn: counted?.queryFn ?? skipToken,
    enabled: counted !== null,
  });
  const known = settingsKnown({
    media: galleryCounts(gallery.pages) !== null,
    starred: starredCount(starred.pages) !== null,
    features: features !== null,
    space: space.kind !== "loading",
    members:
      target.group !== true || memberTotal(members.members.pages) !== null,
    memories: paid.kind !== "ready" || !memories.isPending,
  });
  const patient = useWaitedPast(!known, CHAT_SETTINGS_WAIT_MS);
  return known || patient;
}
