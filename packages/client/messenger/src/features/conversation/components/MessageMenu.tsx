import * as Sentry from "@sentry/react-native";
import { setStringAsync } from "expo-clipboard";
import { useRouter } from "expo-router";
import { Fragment, useContext, useState } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MENU_MEMORIES_SHOWN } from "../../../limits";
import type { CanonicalChatRef } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import type { Layout } from "../../../ui/components/layout";
import { SPACE } from "../../../ui/theme/scale";
import { useChatSpaces } from "../../memories/search-api";
import { usePaidAccount } from "../../groups/api";
import { MemoriesContext } from "../memories";
import { useMessageReactions, useReactToMessage } from "../message-actions";
import { ownReaction, reactionChoices, reactionRequest } from "../reactions";
import {
  menuActions,
  placeMenu,
  type MenuCapabilities,
  type MenuPress,
} from "../message-menu";
import { memoryEntries, type MemoryEntry } from "../memory-marks";
import { RememberContext, type Remember } from "../remember";
import { rememberRow, requestOf } from "../remember-row";
import { chatMemoriesRoute, sourcesRoute, type ChatRoute } from "../routes";
import { useRememberRequest } from "../../memories/remember";
import { useChatFeatureRead } from "../../chats/chat-features";
import { MemoriesGroup } from "./MemoriesGroup";
import { MessageMenuView } from "./MessageMenuView";
import { ReactionsRow } from "./ReactionsRow";
import { RememberRowView } from "./RememberRowView";

/** The menu's width, and the room it keeps to the window's edges. */
const MENU_WIDTH = 300;
const MARGIN = SPACE.lg;
/** The room between the actions and the Memories group. */
const GROUP_GAP = SPACE.sm;

type MenuHostProps = {
  press: MenuPress;
  chat: ChatRoute;
  onClose: () => void;
};

/** The Remember this row of one message: its request's state, from the chat's ledger. */
function RememberHost(props: r<MenuHostProps & { remember: Remember }>) {
  const { remember } = props;
  const messageId = props.press.event.messageId;
  const entry = remember.ledger.get(messageId);
  const requestId = requestOf(entry);
  const request = useRememberRequest(remember.account, requestId);
  const spaceOf = useChatSpaces(usePaidAccount());
  return (
    <RememberRowView
      row={rememberRow(entry, request.progress)}
      space={spaceOf(props.chat.chatKey)}
      onRemember={() => remember.start(messageId)}
      onUndo={(memoryId: string) =>
        remember.undo(messageId, requestId, memoryId)
      }
    />
  );
}

/** The message's memories with their text, owner and Space as the server listed them; nothing when it has none. */
function MemoriesHost(props: r<MenuHostProps & { layout: Layout }>) {
  const router = useRouter();
  const { account, byMessage } = useContext(MemoriesContext);
  const found = byMessage.get(props.press.event.messageId);
  if (account === null || found === undefined || found.count <= 0) return null;
  const entries = memoryEntries(found.memories, MENU_MEMORIES_SHOWN);
  return (
    <MemoriesGroup
      layout={props.layout}
      entries={entries}
      count={found.count}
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

export type MessageMenuProps = MenuHostProps & {
  /** The account and chat the message belongs to, which the reactions go through. */
  account: LinkedLocalAccount;
  chatRef: CanonicalChatRef;
  /** The chat sends from this app, so Reply is offered. */
  canReply: boolean;
  /** Reply to the message: the composer's reply context and, in a Space, the reply sheet. */
  onReply: (press: r<MenuPress>) => void;
};

/**
 * The reactions above a pressed message, when the chat's source takes them:
 * the account's own is shown picked, and a tap reacts or takes it back.
 */
function ReactionsHost(props: r<MessageMenuProps & { layout: Layout }>) {
  const { account, chat, press } = props;
  const features = useChatFeatureRead(
    account.connection,
    chat.chatKey,
    props.chatRef,
  );
  const counts = useMessageReactions(
    account,
    chat.chatKey,
    press.event.messageId,
  );
  const react = useReactToMessage(account, props.chatRef, chat.chatKey);
  const choices = reactionChoices(features?.reactions ?? null);
  if (press.event.removed || choices.length === 0) return null;
  const own = ownReaction(counts);
  return (
    <ReactionsRow
      choices={choices}
      own={own}
      layout={props.layout}
      onReact={(emoji: string) => {
        props.onClose();
        react.mutate({
          messageId: press.event.messageId,
          partId: press.event.partId,
          emoji: reactionRequest(emoji, own),
        });
      }}
    />
  );
}

/**
 * The long-press menu of one message. It lists the reactions the chat takes,
 * Reply, Copy and Remember this as far as the chat and the account allow, and
 * the message's memories; the lifted bubble stays where it was pressed.
 */
export function MessageMenu(props: r<MessageMenuProps>) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [stackHeight, setStackHeight] = useState(0);
  const remember = useContext(RememberContext);
  const { press, onClose } = props;
  const can: MenuCapabilities = {
    canReply: props.canReply,
    canRemember: remember !== null,
  };
  const placement = placeMenu({
    rect: press.rect,
    mine: press.mine,
    stackHeight,
    window,
    insets,
    margin: MARGIN,
    width: MENU_WIDTH,
  });
  return (
    <MessageMenuView
      press={press}
      placement={placement}
      windowWidth={window.width}
      bottomRoom={insets.bottom + MARGIN}
      actions={menuActions(press.event, can)}
      reactions={
        <ReactionsHost
          {...props}
          layout={{ marginBottom: GROUP_GAP, marginLeft: placement.menuLeft }}
        />
      }
      remember={
        remember === null ? null : (
          <Fragment key="remember">
            <RememberHost {...props} remember={remember} />
          </Fragment>
        )
      }
      memories={
        <MemoriesHost
          press={press}
          chat={props.chat}
          onClose={onClose}
          layout={{
            marginTop: GROUP_GAP,
            marginLeft: placement.menuLeft,
            width: placement.menuWidth,
          }}
        />
      }
      onReply={() => props.onReply(press)}
      onCopy={() => {
        onClose();
        void setStringAsync(press.event.text).then(
          undefined,
          (error: unknown) => Sentry.captureException(error),
        );
      }}
      onClose={onClose}
      onStackHeight={setStackHeight}
    />
  );
}
