import { useRouter } from "expo-router";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { useConfirm } from "../../../ui/form/ConfirmHost";
import { chatMemoriesRoute, type ChatRoute } from "../../conversation/routes";
import {
  useClearChatMemories,
  useClearMemoriesProgress,
} from "../../memories/api";
import { useAnnounce } from "../../../ui";
import { useChatMemoryCount } from "../api";
import { clearCaption, clearStep } from "../clear";
import { clearMemoriesQuestion } from "../confirmations";
import { MemoriesView } from "./MemoriesView";
import type { MemoryClearView } from "./PrivacyView";

function Memories(props: r<{ account: ReadyAccount; chat: ChatRoute }>) {
  const router = useRouter();
  const { chat } = props;
  const count = useChatMemoryCount(props.account, chat.chatKey);
  return (
    <MemoriesView
      count={count}
      onOpen={() => router.push(chatMemoriesRoute(chat))}
    />
  );
}

/**
 * This chat's memories. They are the person's own and live on their account,
 * so without a signed-in account there are none to show.
 */
export function MemoriesSection(props: r<{ chat: ChatRoute }>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready") return null;
  return <Memories account={paid.account} chat={props.chat} />;
}

/**
 * Clearing this chat's memories, for the Privacy & Security section: the
 * count that decides whether there is anything to clear, the clear job and
 * how far it has got, and the confirmation that starts it. A clear that did
 * not go through is announced.
 */
export function useMemoryClear(
  account: ReadyAccount,
  chat: r<ChatRoute>,
  title: string,
): MemoryClearView {
  const ask = useConfirm();
  const count = useChatMemoryCount(account, chat.chatKey);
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
    count,
    clear: step,
    cleared:
      progress.progress?.kind === "status"
        ? progress.progress.clearedCount
        : null,
    onAskClear: () =>
      ask(
        clearMemoriesQuestion(count, title, () => start.mutate(chat.chatKey)),
      ),
  };
}
