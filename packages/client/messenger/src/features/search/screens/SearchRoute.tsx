import { ChatKey } from "@common/contracts/primitives";
import { Redirect, useLocalSearchParams } from "expo-router";
import { chatsSearchRoute } from "../../conversation/routes";
import { ChatSearchScreen } from "./ChatSearchScreen";

/**
 * `/search`. Search of every chat is the search bar on Chats, so a link to
 * `/search` opens Chats with the bar open; with a `chatKey` it is the search
 * of that chat, pushed over its conversation.
 */
export function SearchRoute() {
  const params = useLocalSearchParams<{ chatKey?: string | string[] }>();
  if (!ChatKey.allows(params.chatKey))
    return <Redirect href={chatsSearchRoute()} />;
  return <ChatSearchScreen />;
}
