import { useEffect, useMemo, useRef } from "react";
import type { SendRecord } from "@common/contracts/native/send";
import type { CanonicalChatRef } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useSends } from "../composer/api";
import type { ComposerModel } from "../composer/hooks/useComposer";
import type { Timeline } from "./api";
import { oneTimeline, type OneTimeline, type SeenSends } from "./one-timeline";

/**
 * The chat's messages and the user's sends as one list (`oneTimeline`): the
 * saved sends are read with the messages, and older pages of them are read
 * while the oldest one loaded still waits for its echo, so a send never stays
 * out of the list because of a page boundary.
 */
export function useOneTimeline(
  input: r<{
    account: LinkedLocalAccount;
    chat: CanonicalChatRef;
    chatKey: string;
    timeline: Timeline;
    composer: ComposerModel;
  }>,
): OneTimeline {
  const { account, chat, chatKey, timeline, composer } = input;
  const sends = useSends(account.connection, chatKey, chat);
  const records = useMemo(
    () => sends.data?.pages.flatMap((page) => page.records) ?? [],
    [sends.data],
  );
  const oldest: r<SendRecord> | undefined = records.at(-1);
  const waiting = oldest !== undefined && oldest.text !== null;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = sends;
  useEffect(() => {
    if (waiting && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [waiting, hasNextPage, isFetchingNextPage, fetchNextPage]);
  // What was drawn is remembered after each render that drew it: a saved send loses its words at the echo, and the echo's message may not be read yet.
  const seen = useRef<SeenSends>(new Map());
  const { live, state } = composer;
  const refusalShown = state.kind === "not_sent" && state.refused;
  const retryable =
    state.kind === "not_sent" && !state.refused && composer.canSend;
  const merged = useMemo(
    () =>
      oneTimeline({
        events: timeline.events,
        hasOlder: timeline.hasOlder,
        records,
        live,
        refusalShown,
        seen: seen.current,
        retryable,
      }),
    [
      timeline.events,
      timeline.hasOlder,
      records,
      live,
      refusalShown,
      retryable,
    ],
  );
  useEffect(() => {
    seen.current = merged.seen;
  }, [merged]);
  // The first paint never waits for the saved sends (C146): the page is drawn at once, and a send still waiting from before is added at its time when its read answers.
  return merged;
}
