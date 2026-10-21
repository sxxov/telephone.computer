import { useQuery } from "@tanstack/react-query";
import { senderLabel } from "../../lib/names";
import { useReadModel } from "../../native/context";
import { profilesQuery } from "../../native/queries";
import type { ConversationTarget } from "../conversation/api";
import { profilesBySender } from "../conversation/senders";
import { useStarred } from "./api";
import type { TextRow } from "./rows";
import { starredEvents, starredRowOf, starredSenders } from "./starred";

/**
 * A chat's starred messages as text rows, newest first, with the read's state
 * for a paged section: in a group each row names its sender ("You" for the
 * linked account), read from the profiles once the page names them.
 */
export function useStarredRows(target: r<ConversationTarget>) {
  const readModel = useReadModel();
  const starred = useStarred(target);
  const events = starredEvents(starred.pages);
  const ownId = target.chat?.account.accountId ?? "";
  const senders = starredSenders(events, ownId);
  const profiles = useQuery({
    ...profilesQuery(readModel, target.connection, senders),
    enabled: senders.length > 0,
  });
  const names = profilesBySender(profiles.data ?? []);
  const now = Date.now();
  const name = (senderId: string): string | null =>
    target.group !== true
      ? null
      : senderId === ownId
        ? "You"
        : senderLabel(senderId, names.get(senderId)).text;
  const items: readonly TextRow[] = events.map((event) =>
    starredRowOf(event, name(event.senderId), now),
  );
  return {
    items,
    state: starred.state,
    failed: starred.failed,
    hasMore: starred.hasMore,
    loadingMore: starred.loadingMore,
    loadMore: starred.loadMore,
    retry: starred.retry,
  };
}
