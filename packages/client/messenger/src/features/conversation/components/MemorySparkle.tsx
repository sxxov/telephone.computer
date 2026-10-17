import { useRouter } from "expo-router";
import { useContext, useState } from "react";
import { Sparkle } from "../../../ui/components/Sparkle";
import type { MessageMemories } from "../../memories/actions";
import { MemoriesContext } from "../memories";
import { memoryEntries, type MemoryEntry } from "../memory-marks";
import type { SparkleTone } from "../bubble-view";
import { chatMemoriesRoute, sourcesRoute, type ChatRoute } from "../routes";
import { MemoryPopoverView } from "./MemoryPopoverView";

type SparkleProps = {
  chat: ChatRoute;
  /** How the sparkle is drawn: on the user's bubble, on a photo's pill, or in the tint. */
  tone: SparkleTone;
  memories: MessageMemories;
};

/**
 * A message's memory sparkle with its popover (C128, C132): tapping it opens
 * the system popover on iOS and a Material menu on Android, attached to the
 * sparkle, which shows the memory or memories and leads to their sources.
 * Without a signed-in account no memory can be read, so the sparkle only marks
 * the message.
 */
export function MemorySparkle(props: r<SparkleProps>) {
  const router = useRouter();
  const { account } = useContext(MemoriesContext);
  const [open, setOpen] = useState(false);
  const entries = memoryEntries(props.memories.memories);
  const { tone } = props;
  if (account === null)
    return <Sparkle count={props.memories.count} tone={tone} />;
  return (
    <MemoryPopoverView
      sparkle={
        <Sparkle
          count={props.memories.count}
          tone={tone}
          onPress={() => setOpen(true)}
        />
      }
      entries={entries}
      count={props.memories.count}
      open={open}
      onOpenChange={setOpen}
      onOpenMemory={(id: string) => {
        setOpen(false);
        const entry = entries.find(
          (candidate: r<MemoryEntry>) => candidate.id === id,
        );
        router.push(sourcesRoute(id, entry?.ownerId ?? null));
      }}
      onViewAll={() => {
        setOpen(false);
        router.push(chatMemoriesRoute(props.chat));
      }}
    />
  );
}
