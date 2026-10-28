import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ConversationFrame, EmptyState } from "../../../ui";
import { Conversation } from "../components/Conversation";
import { ConversationOpening } from "../components/ConversationOpening";
import { useLocalStores } from "../../../db/stores";
import { useLinkedAccounts } from "../../connections/api";
import { useMediaImage, type MediaImage } from "../../media/api";
import { useNotificationFocus } from "../../push/api";
import {
  useChatGroupId,
  useConversationTarget,
  type ConversationTarget,
} from "../api";
import {
  ConversationHeader,
  type ChatTitle,
} from "../components/ConversationHeader";
import { chatSearchRoute, chatSettingsRoute } from "../routes";
import { notOnThisPhone } from "../../../lib/copy";

/** The bar's title: the chat's name and network, and its avatar's photo. */
function titleOf(target: r<ConversationTarget>, image: MediaImage): ChatTitle {
  return {
    title: target.title,
    network: target.connection.network,
    memberCount: target.memberCount,
    group: target.group,
    image,
  };
}

/** The native bar's title view and Search button, once the chat is known. */
function Header(props: r<{ target: ConversationTarget | null }>) {
  const router = useRouter();
  const { target } = props;
  const image = useMediaImage(
    target?.connection ?? null,
    target?.avatar ?? null,
  );
  const chatKey = target?.chatKey;
  const network = target?.connection.network;
  // Stable, so the bar is told about its title only when the chat changes.
  const onOpenSettings = useCallback(() => {
    if (chatKey !== undefined && network !== undefined)
      router.push(chatSettingsRoute({ chatKey, network }));
  }, [router, chatKey, network]);
  const onSearch = useCallback(() => {
    if (chatKey !== undefined && network !== undefined)
      router.push(chatSearchRoute({ chatKey, network }));
  }, [router, chatKey, network]);
  return (
    <ConversationHeader
      chat={target === null ? null : titleOf(target, image)}
      onOpenSettings={onOpenSettings}
      onSearch={onSearch}
    />
  );
}

/**
 * What a chat that is not known (yet) is: a state it will end in, in words (a chat this phone does not hold, one to
 * open from Chats, drafts that could not be opened), or null while it is still being found (its connection opening,
 * its list row, the phone's stores), which the screen shows as the conversation's own opening frame and never as a
 * line about loading (OWN-6).
 */
function ending(
  target: r<ConversationTarget> | null,
  opening: boolean,
  draftsFailed: boolean,
): { title: string } | null {
  if (target === null)
    return opening ? null : { title: notOnThisPhone("chat") };
  if (target.unlisted) return { title: "Open this chat from Chats." };
  return draftsFailed
    ? { title: "Drafts could not be opened on this device." }
    : null;
}

/**
 * One chat's timeline and composer, opened from the chat list or a search.
 * The bar is the system's (iOS 26 draws it over the timeline, Android's top
 * app bar takes its own row); its route declares it, and the header here adds
 * the chat's title view and Search. The timeline's scroll view and the
 * composer's layer follow the keyboard frame by frame (keyboard-controller's
 * provider is the app's layout's).
 *
 * `opening` is the push's first frame (`PushedScreen`): the same screen, so it is
 * the same tree and nothing is mounted twice, with the chat's own header from its
 * list row, the conversation's placeholder messages and the composer at its final
 * height, and none of the timeline's own work (OWN-6).
 */
export function ConversationScreen(props: r<{ opening?: boolean }>) {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const target = useConversationTarget(params, linked.accounts);
  const chat = target?.chat ?? null;
  // This chat gets no notification while it is on screen (M4b).
  useNotificationFocus(target?.chatKey ?? null);
  // The chat's own Space binds suggestions and the wand, whichever tab opened it.
  const space = useChatGroupId(params.chatKey);
  // Android's selection mode takes the bar over; when it ends the bar is drawn again, whole (AD5-10).
  const [barRound, setBarRound] = useState(0);
  const said = ending(
    target,
    linked.status === "Opening connections",
    stores.isError,
  );
  const ready =
    props.opening !== true &&
    said === null &&
    target !== null &&
    chat !== null &&
    stores.data !== undefined;
  return (
    <ConversationFrame>
      <Header key={barRound} target={target} />
      {ready ? (
        <Conversation
          account={chat.account}
          chat={chat.ref}
          chatKey={target.chatKey}
          drafts={stores.data.drafts}
          groupId={space.groupId}
          groupPending={space.pending}
          group={target.group}
          onSelectionEnd={() => setBarRound((round: number) => round + 1)}
        />
      ) : props.opening !== true && said !== null ? (
        <EmptyState icon="chats" title={said.title} />
      ) : (
        <ConversationOpening group={target?.group ?? null} />
      )}
    </ConversationFrame>
  );
}
