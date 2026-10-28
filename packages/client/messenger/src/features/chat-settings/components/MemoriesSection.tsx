import { useRouter } from "expo-router";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { chatMemoriesRoute, type ChatRoute } from "../../conversation/routes";
import {
  useClearChatMemories,
  useClearMemoriesProgress,
} from "../../memories/api";
import { useAnnounce } from "../../../ui";
import { useChatMemoryCount } from "../api";
import { clearCaption, clearStep } from "../clear";
import type { MemoryCount } from "../memory-count";
import { askFirst } from "../ask";
import { clearMemoriesQuestion } from "../confirmations";
import { MemoriesView, type MemoryClearView } from "./MemoriesView";

function Memories(
  props: r<{ account: ReadyAccount; chat: ChatRoute; title: string }>,
) {
  const router = useRouter();
  const { chat } = props;
  const count = useChatMemoryCount(props.account, chat.chatKey);
  const clear = useMemoryClear(props.account, chat, props.title, count);
  return (
    <MemoriesView
      count={count}
      clear={clear}
      onOpen={() => router.push(chatMemoriesRoute(chat))}
    />
  );
}

/** The row before the account is known: the same row, its count on its way. */
function Waiting(props: r<{ chat: ChatRoute }>) {
  const router = useRouter();
  return (
    <MemoriesView
      count={{ kind: "loading" }}
      clear={null}
      onOpen={() => router.push(chatMemoriesRoute(props.chat))}
    />
  );
}

/**
 * This chat's memories, and Clear all memories at the end of the section
 * (ui.md 3.5). They are the person's own and live on their account, so without
 * a signed-in account there are none to show. While the account is still read
 * the row is drawn at once with its count on its way (C146: nothing above or
 * below it waits for it).
 */
export function MemoriesSection(props: r<{ chat: ChatRoute; title: string }>) {
  const paid = usePaidAccount();
  if (paid.kind === "checking") return <Waiting chat={props.chat} />;
  if (paid.kind !== "ready") return null;
  return (
    <Memories account={paid.account} chat={props.chat} title={props.title} />
  );
}

/**
 * Clearing this chat's memories, for the Memories section: the clear job and
 * how far it has got, and the confirmation that starts it (the count decides
 * whether there is anything to clear, and what the question names). A clear
 * that did not go through is announced.
 */
function useMemoryClear(
  account: ReadyAccount,
  chat: r<ChatRoute>,
  title: string,
  count: r<MemoryCount>,
): MemoryClearView {
  const start = useClearChatMemories(account);
  const job =
    start.data?.kind === "started" || start.data?.kind === "existing"
      ? start.data.jobId
      : null;
  const progress = useClearMemoriesProgress(account, job);
  const step = clearStep(
    { status: start.status, data: start.data },
    progress.progress,
    progress.failed,
  );
  // A clear that did not go through is announced; its other outcomes are not failures.
  useAnnounce(step === "failed" || step === "busy" ? clearCaption(step) : null);
  return {
    step,
    cleared:
      progress.progress?.kind === "status"
        ? progress.progress.clearedCount
        : null,
    onAskClear: () =>
      askFirst(clearMemoriesQuestion(count, title), () =>
        start.mutate(chat.chatKey),
      ),
  };
}
