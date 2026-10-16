import { useRouter } from "expo-router";
import { useContext } from "react";
import { View } from "react-native";
import { Popover } from "../../../ui/components/Popover";
import { Sparkle } from "../../../ui/components/Sparkle";
import { useAnchor } from "../../../ui/components/useAnchor";
import type { MessageMemories } from "../../memories/actions";
import { MemoriesContext } from "../memories";
import { memoryEntries, type MemoryEntry } from "../memory-marks";
import { chatMemoriesRoute, sourcesRoute, type ChatRoute } from "../routes";
import { MemoryPopoverView } from "./MemoryPopoverView";

type SparkleProps = {
  chat: ChatRoute;
  /** The sparkle is drawn light, on the user's tint or a photo's pill. */
  light: boolean;
  memories: MessageMemories;
};

function PopoverBody(props: r<SparkleProps & { onClose: () => void }>) {
  const router = useRouter();
  const entries = memoryEntries(props.memories.memories);
  return (
    <MemoryPopoverView
      entries={entries}
      count={props.memories.count}
      onOpenMemory={(id: string) => {
        props.onClose();
        const entry = entries.find(
          (candidate: r<MemoryEntry>) => candidate.id === id,
        );
        router.push(sourcesRoute(id, entry?.ownerId ?? null));
      }}
      onViewAll={() => {
        props.onClose();
        router.push(chatMemoriesRoute(props.chat));
      }}
    />
  );
}

/**
 * A message's memory sparkle with its popover (C128): tapping it opens the
 * popover anchored on the sparkle, which shows the memory or memories and
 * leads to their sources.
 */
export function MemorySparkle(props: r<SparkleProps>) {
  const anchor = useAnchor();
  const { account } = useContext(MemoriesContext);
  return (
    <>
      <View ref={anchor.ref} collapsable={false}>
        <Sparkle
          count={props.memories.count}
          tone={props.light ? "onBubble" : "tint"}
          onPress={anchor.open}
        />
      </View>
      <Popover
        visible={anchor.rect !== null && account !== null}
        anchor={anchor.rect}
        onClose={anchor.close}
        label="Message memories"
      >
        {account !== null && <PopoverBody {...props} onClose={anchor.close} />}
      </Popover>
    </>
  );
}
