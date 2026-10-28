import type { CanonicalChatRef } from "@common/contracts/source";
import { useEffect, useMemo, useRef } from "react";
import { useSends } from "../../composer/api";
import { withLiveSend } from "../../composer/live-send";
import type { ComposerModel } from "../../composer/hooks/useComposer";
import { unshownSends } from "../../composer/send-state";
import { useBubbleRadii } from "../bubble-radii";
import type { ConversationProps } from "../model";
import { sendRows } from "../sends";
import { SendRows } from "./SendRows";

/** The user's sends the chat does not show yet, below the newest message. */
export function SendFooter(
  props: r<{
    account: ConversationProps["account"];
    chat: CanonicalChatRef;
    chatKey: string;
    composer: ComposerModel;
  }>,
) {
  const { composer } = props;
  const sends = useSends(props.account.connection, props.chatKey, props.chat);
  const pages = sends.data?.pages;
  const live = composer.live;
  // The send whose bubble was drawn on its way: its saved record is bridged until the runtime's list has it, which a chat opened later does not need.
  const drawn = useRef<string | null>(null);
  const records = useMemo(
    () =>
      withLiveSend(
        unshownSends(pages ?? []),
        pages ?? [],
        live,
        composer.state,
        drawn.current,
      ),
    [pages, live, composer.state],
  );
  useEffect(() => {
    if (live?.entry.status === "queued") drawn.current = live.entry.commandId;
  }, [live]);
  // Retry sends the draft again: it still holds the latest send when that failed and may be sent.
  const retryable =
    composer.state.kind === "not_sent" &&
    !composer.state.refused &&
    composer.canSend;
  return (
    <SendRows
      rows={sendRows(records, useBubbleRadii(), retryable)}
      hasOlder={sends.hasNextPage}
      onLoadOlder={() => void sends.fetchNextPage()}
      onRetry={composer.send}
    />
  );
}
