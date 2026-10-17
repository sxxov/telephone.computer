import { useRouter } from "expo-router";
import { STARRED_COUNT_PAGE } from "../../../limits";
import type { ConversationTarget } from "../../conversation/api";
import { starredRoute } from "../../conversation/routes";
import { useChatFeatureRead } from "../../chats/chat-features";
import { useStarred } from "../api";
import { showsStarred, starredCount } from "../starred";
import { StarredGroup } from "./StarredGroup";

/**
 * The chat's starred messages: how many there are, and a way to open them.
 * Shown where the source takes stars or the chat has some, and nowhere else.
 */
export function StarredSection(props: r<{ target: ConversationTarget }>) {
  const router = useRouter();
  const { target } = props;
  const features = useChatFeatureRead(
    target.connection,
    target.chatKey,
    target.chat?.ref ?? null,
  );
  const count = starredCount(
    useStarred(target, STARRED_COUNT_PAGE).data?.pages,
  );
  if (!showsStarred(features?.star === true, count) || count === null)
    return null;
  return (
    <StarredGroup
      count={count}
      onOpen={() =>
        router.push(
          starredRoute({
            chatKey: target.chatKey,
            network: target.connection.network,
          }),
        )
      }
    />
  );
}
