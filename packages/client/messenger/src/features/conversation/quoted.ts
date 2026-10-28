import type { LocalConnection } from "@common/contracts/connector";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useReadModel } from "../../native/context";
import { quotedQuery } from "../../native/queries";
import { unopenedConnection } from "../../native/read-model";
import { indexReplies, quotedIds, type Replies } from "./replies";

const NONE: readonly r<TimelineEvent>[] = [];

/**
 * The messages the loaded replies quote that are not loaded themselves, read by reference from the phone (V20): the first page's
 * quotes are whole when it is drawn, and a reply whose target is on the phone never changes height when an older page loads.
 * `pending` is a read still out (the quotes in it draw as placeholders at the full quote's geometry); a failed read leaves the
 * quotes as "an earlier message". A set of ids that changes (an older page loaded) keeps the answers already read.
 */
function useQuotedMessages(
  connection: r<LocalConnection> | null,
  chatKey: string,
  events: readonly r<TimelineEvent>[],
): { quoted: readonly r<TimelineEvent>[]; pending: boolean } {
  const readModel = useReadModel();
  const ids = useMemo(() => quotedIds(events), [events]);
  const enabled = connection !== null && ids.length > 0;
  const query = useQuery({
    ...quotedQuery(
      readModel,
      connection ?? unopenedConnection("whatsapp"),
      chatKey,
      ids,
    ),
    enabled,
    placeholderData: keepPreviousData,
  });
  if (!enabled) return { quoted: NONE, pending: false };
  return {
    quoted: query.data ?? NONE,
    pending: query.isPending || query.isPlaceholderData,
  };
}

/** The chat's reply links, resolved within the loaded messages and the quoted ones read by reference. */
export function useReplies(
  connection: r<LocalConnection> | null,
  chatKey: string,
  events: readonly r<TimelineEvent>[],
): {
  replies: Replies;
  quoted: readonly r<TimelineEvent>[];
  quotesPending: boolean;
} {
  const { quoted, pending } = useQuotedMessages(connection, chatKey, events);
  const replies = useMemo(() => indexReplies(events, quoted), [events, quoted]);
  return { replies, quoted, quotesPending: pending };
}
