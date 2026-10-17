import { useRouter } from "expo-router";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { useConfirm } from "../../groups/components/form/ConfirmHost";
import { chatMemoriesRoute, type ChatRoute } from "../../conversation/routes";
import {
  useClearChatMemories,
  useClearMemoriesProgress,
} from "../../memories/api";
import { useAnnounce } from "../announce";
import { useChatMemoryCount } from "../api";
import { clearCaption, clearStep } from "../clear";
import { clearMemoriesQuestion } from "../confirmations";
import { MemoriesView } from "./MemoriesView";

function Memories(
  props: r<{ account: ReadyAccount; chat: ChatRoute; title: string }>,
) {
  const router = useRouter();
  const ask = useConfirm();
  const { account, chat } = props;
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
  return (
    <MemoriesView
      count={count}
      clear={step}
      cleared={
        progress.progress?.kind === "status"
          ? progress.progress.clearedCount
          : null
      }
      onOpen={() => router.push(chatMemoriesRoute(chat))}
      onAskClear={() =>
        ask(
          clearMemoriesQuestion(count, props.title, () =>
            start.mutate(chat.chatKey),
          ),
        )
      }
    />
  );
}

/**
 * This chat's memories. They are the person's own and live on their account,
 * so without a signed-in account there are none to show.
 */
export function MemoriesSection(props: r<{ chat: ChatRoute; title: string }>) {
  const paid = usePaidAccount();
  if (paid.kind !== "ready") return null;
  return <Memories account={paid.account} {...props} />;
}
