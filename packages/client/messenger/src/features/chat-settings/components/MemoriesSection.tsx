import { useRouter } from "expo-router";
import { useState } from "react";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { chatMemoriesRoute, type ChatRoute } from "../../conversation/routes";
import {
  useClearChatMemories,
  useClearMemoriesProgress,
} from "../../memories/api";
import { useChatMemoryCount } from "../api";
import { clearStep } from "../clear";
import { MemoriesGroup } from "./MemoriesGroup";

function Memories(
  props: r<{ account: ReadyAccount; chat: ChatRoute; title: string }>,
) {
  const router = useRouter();
  const { account, chat } = props;
  const count = useChatMemoryCount(account, chat.chatKey);
  const start = useClearChatMemories(account);
  const job =
    start.data?.kind === "started" || start.data?.kind === "existing"
      ? start.data.jobId
      : null;
  const progress = useClearMemoriesProgress(account, job);
  const [asking, setAsking] = useState(false);
  return (
    <MemoriesGroup
      title={props.title}
      count={count}
      clear={clearStep(
        { status: start.status, data: start.data },
        progress.progress,
        progress.failed,
      )}
      asking={asking}
      onOpen={() => router.push(chatMemoriesRoute(chat))}
      onAskClear={() => setAsking(true)}
      onConfirmClear={() => {
        setAsking(false);
        start.mutate(chat.chatKey);
      }}
      onCancel={() => setAsking(false)}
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
