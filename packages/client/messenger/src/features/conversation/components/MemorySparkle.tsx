import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import { View } from "react-native";
import { Popover } from "../../../ui/components/Popover";
import { Sparkle } from "../../../ui/components/Sparkle";
import { useAnchor } from "../../../ui/components/useAnchor";
import type { MessageMemories } from "../../memories/actions";
import { chatMemoriesQuery } from "../../memories/search-queries";
import type { ReadyAccount } from "../../groups/api";
import { MemoriesContext } from "../memories";
import { memoryEntries, ownedTexts } from "../memory-marks";
import { chatMemoriesRoute, sourcesRoute, type ChatRoute } from "../routes";
import { MemoryPopoverView } from "./MemoryPopoverView";

type SparkleProps = {
  /** What the memory search is asked for to find this message's memories: its text. */
  query: string;
  chat: ChatRoute;
  /** The sparkle is drawn light, on the user's tint or a photo's pill. */
  light: boolean;
  memories: MessageMemories;
};

/**
 * The text of the caller's own memories among these ids. They are found in
 * what Search reads for the chat: the memories that best match the message's
 * own text, and the chat's newest page. Both are cached under Search's keys,
 * which is where the Sources sheet finds a memory, so a memory shown here is
 * one it can open. An id not found is another member's memory, whose text
 * only they can read.
 */
function useOwnedTexts(
  account: ReadyAccount,
  chatKey: string,
  query: string,
  ids: readonly string[],
): ReadonlyMap<string, string> {
  const matching = useQuery({
    ...chatMemoriesQuery(account.api.client, account.userId, chatKey, query),
    enabled: query !== "",
  });
  const newest = useQuery(
    chatMemoriesQuery(account.api.client, account.userId, chatKey, ""),
  );
  return ownedTexts([...(matching.data ?? []), ...(newest.data ?? [])], ids);
}

function PopoverBody(
  props: r<
    SparkleProps & {
      account: ReadyAccount;
      chatKey: string;
      onClose: () => void;
    }
  >,
) {
  const router = useRouter();
  const ids = props.memories.memoryIds.slice(0, 2);
  const owned = useOwnedTexts(props.account, props.chatKey, props.query, ids);
  return (
    <MemoryPopoverView
      entries={memoryEntries(ids, owned)}
      count={props.memories.count}
      onOpenMemory={(id: string) => {
        props.onClose();
        router.push(sourcesRoute(props.chat, id));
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
  const { account, chatKey } = useContext(MemoriesContext);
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
        {account !== null && (
          <PopoverBody
            {...props}
            account={account}
            chatKey={chatKey}
            onClose={anchor.close}
          />
        )}
      </Popover>
    </>
  );
}
