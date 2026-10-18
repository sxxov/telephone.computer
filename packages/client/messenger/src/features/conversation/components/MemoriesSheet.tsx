import { useRouter } from "expo-router";
import { useContext } from "react";
import { MemoriesContext } from "../memories";
import { memoryEntries, type MemoryEntry } from "../memory-marks";
import { MessageStateContext } from "../message-state";
import { chatMemoriesRoute, sourcesRoute, type ChatRoute } from "../routes";
import { MemoriesSheetView } from "./MemoriesSheetView";

/**
 * The memories sheet of the conversation: one sheet for whichever message's
 * sparkle (or Android's selection bar) asked for it, reading that message's
 * memories from the ones read for the messages on screen.
 */
export function MemoriesSheet(props: r<{ chat: ChatRoute }>) {
  const router = useRouter();
  const state = useContext(MessageStateContext);
  const { byMessage } = useContext(MemoriesContext);
  const open = state.memoriesOf;
  const found = open === null ? undefined : byMessage.get(open);
  const entries = found === undefined ? null : memoryEntries(found.memories);
  const close = () => state.openMemories(null);
  return (
    <MemoriesSheetView
      entries={entries}
      count={found?.count ?? 0}
      onClose={close}
      onOpenMemory={(id: string) => {
        close();
        const entry = entries?.find(
          (candidate: r<MemoryEntry>) => candidate.id === id,
        );
        router.push(sourcesRoute(id, entry?.ownerId ?? null));
      }}
      onViewAll={() => {
        close();
        router.push(chatMemoriesRoute(props.chat));
      }}
    />
  );
}
