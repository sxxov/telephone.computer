import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConversationFrame, EmptyState } from "../../../ui";
import { Conversation } from "../components/Conversation";
import { ConversationOpening } from "../components/ConversationOpening";
import { useLocalStores } from "../../../db/stores";
import type { DraftStore } from "../../../data/drafts";
import { useChatFeatureRead } from "../../chats/chat-features";
import { useLinkedAccounts } from "../../connections/api";
import { useMediaImage, type MediaImage } from "../../media/api";
import { useNotificationFocus } from "../../push/api";
import {
  useChatGroupId,
  useConversationTarget,
  useTimelineInHand,
  type ConversationTarget,
} from "../api";
import {
  ConversationHeader,
  type ChatTitle,
} from "../components/ConversationHeader";
import { chatSearchRoute, chatSettingsRoute } from "../routes";
import { notOnThisPhone } from "../../../lib/copy";
import { systemTimers } from "../../../timers";

/** The bar's title: the chat's name and network, and its avatar's photo. */
function titleOf(target: r<ConversationTarget>, image: MediaImage): ChatTitle {
  return {
    title: target.title,
    network: target.connection.network,
    memberCount: target.memberCount,
    group: target.group,
    image,
    photoPending: target.avatar !== null && image.state.kind === "waiting",
  };
}

/** The native bar's title view and Search button, once the chat is known. */
function Header(
  props: r<{
    target: ConversationTarget | null;
    /** The network of a chat that is being found: its list row is not read yet (V7). */
    finding: ConversationTarget["connection"]["network"] | null;
  }>,
) {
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
      finding={props.finding}
      onOpenSettings={onOpenSettings}
      onSearch={onSearch}
    />
  );
}

/** The chat the bar's title is drawn from: one whose list row is read; none for an unknown or unlisted chat, or one still being found. */
function headed(
  target: r<ConversationTarget> | null,
): r<ConversationTarget> | null {
  return target === null || target.unlisted || target.chat === null
    ? null
    : target;
}

/** The network of a chat that is being found (its list row is not read yet): the bar's title is a placeholder on it (V7). */
function findingNetwork(
  target: r<ConversationTarget> | null,
): ConversationTarget["connection"]["network"] | null {
  return target !== null && target.chat === null && !target.unlisted
    ? target.connection.network
    : null;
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
 * Whether two frames have been drawn: the conversation's own opening frame is on screen and the push has started, and
 * the timeline is mounted then, not when the push's animation has ended (about half a second later): the animation is
 * the system's and does not wait for this thread, and the content arrives with the push (OWN-6).
 */
function useDrawnTwice(): boolean {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setDrawn(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);
  return drawn;
}

/**
 * Whether the screen is still its opening frame, and when the push began. It is the opening frame (`PushedScreen`'s
 * first frame) until two frames are drawn, unless the chat's first page is in hand (it was opened before): its
 * conversation is the push's first frame then (the art director's option C). The cold open's list-wide skeleton counts its
 * 100 ms from `openedAt`, in this frame and in the conversation's.
 */
function useOpeningFrame(
  wanted: boolean,
  target: r<ConversationTarget> | null,
): { opening: boolean; openedAt: number } {
  const drawn = useDrawnTwice();
  const inHand = useTimelineInHand(target);
  const openedAt = useRef(systemTimers.now()).current;
  return { opening: wanted && !drawn && !inHand, openedAt };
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
  // What the chat's source takes (reactions, stars) is read from the push's first frame, so it is in the cache when the first paint needs it (OWN-6).
  useChatFeatureRead(
    target?.connection ?? null,
    target?.chatKey ?? "",
    target?.chat?.ref ?? null,
  );
  // This chat gets no notification while it is on screen (M4b).
  useNotificationFocus(target?.chatKey ?? null);
  // The chat's own Space binds suggestions and the wand, whichever tab opened it.
  const space = useChatGroupId(params.chatKey);
  // Android's selection mode takes the bar over; when it ends the bar is drawn again, whole (AD5-10).
  const [barRound, setBarRound] = useState(0);
  const { opening, openedAt } = useOpeningFrame(props.opening === true, target);
  const said = ending(
    target,
    linked.status === "Opening connections",
    stores.isError,
  );
  return (
    <ConversationFrame>
      {/* A chat this phone does not list has no title view and no Search: the bar's own title, over the kit's empty state. */}
      <Header
        key={barRound}
        target={headed(target)}
        finding={findingNetwork(target)}
      />
      <Body
        opening={opening}
        openedAt={openedAt}
        target={target}
        drafts={stores.data?.drafts ?? null}
        said={said}
        space={space}
        onSelectionEnd={() => setBarRound((round: number) => round + 1)}
      />
    </ConversationFrame>
  );
}

/** What fills the screen under the bar: the conversation, the kit's empty state for a chat that will not open, or the opening frame. */
function Body(
  props: r<{
    opening: boolean;
    openedAt: number;
    target: ConversationTarget | null;
    drafts: DraftStore | null;
    said: { title: string } | null;
    space: { groupId: string | null; pending: boolean };
    onSelectionEnd: () => void;
  }>,
) {
  const { target, drafts, said } = props;
  const chat = target?.chat ?? null;
  // The messages are the phone's and are drawn without waiting for the draft store (it opens in the background, and the composer takes the
  // chat's draft when it has).
  if (!props.opening && said === null && target !== null && chat !== null)
    return (
      <Conversation
        account={chat.account}
        chat={chat.ref}
        chatKey={target.chatKey}
        drafts={drafts}
        groupId={props.space.groupId}
        groupPending={props.space.pending}
        group={target.group}
        openedAt={props.openedAt}
        onSelectionEnd={props.onSelectionEnd}
      />
    );
  if (!props.opening && said !== null)
    return <EmptyState icon="chats" title={said.title} />;
  return (
    <ConversationOpening
      group={target?.group ?? null}
      openedAt={props.openedAt}
      draft={
        drafts === null || target === null || chat === null
          ? null
          : { drafts, owner: target.connection.connectionId, chat: chat.ref }
      }
    />
  );
}
