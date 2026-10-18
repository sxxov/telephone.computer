import { useContext } from "react";
import { Sparkle } from "../../../ui/components/Sparkle";
import type { MessageMemories } from "../../memories/actions";
import type { SparkleTone } from "../bubble-view";
import { MemoriesContext } from "../memories";
import { MessageStateContext } from "../message-state";

type SparkleProps = {
  /** The message the sparkle marks. */
  messageId: string;
  /** How the sparkle is drawn: on the user's bubble, on a photo's pill, or in the tint. */
  tone: SparkleTone;
  memories: MessageMemories;
};

/**
 * A message's memory sparkle (C128): tapping it opens the message's memories
 * in the platform's bottom sheet (C137, `MemoriesSheet`), which leads to their
 * sources. Without a signed-in account no memory can be read, so the sparkle
 * only marks the message.
 */
export function MemorySparkle(props: r<SparkleProps>) {
  const { account } = useContext(MemoriesContext);
  const { openMemories } = useContext(MessageStateContext);
  const { tone } = props;
  if (account === null)
    return <Sparkle count={props.memories.count} tone={tone} />;
  return (
    <Sparkle
      count={props.memories.count}
      tone={tone}
      onPress={() => openMemories(props.messageId)}
    />
  );
}
