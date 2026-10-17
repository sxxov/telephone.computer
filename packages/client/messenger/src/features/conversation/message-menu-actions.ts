import type { CanonicalChatRef } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import { setStringAsync } from "expo-clipboard";
import { useRouter } from "expo-router";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useChatFeatureRead } from "../chats/chat-features";
import { useMessageStarred, useStarMessage } from "./message-actions";
import { forwardable } from "./forward";
import type { MenuCapabilities, MenuPress } from "./message-menu";
import { forwardRoute, messageInfoRoute, type ChatRoute } from "./routes";

type MenuActionsInput = {
  account: LinkedLocalAccount;
  chat: ChatRoute;
  chatRef: CanonicalChatRef;
  press: MenuPress;
  /** The chat takes replies, so Reply is offered. */
  canReply: boolean;
  /** A signed-in account can ask for a memory. */
  canRemember: boolean;
  onClose: () => void;
};

/**
 * What the long-press menu of one message can do, and what its rows do. The
 * chat's source features (M14) decide whether Message info (for the account's
 * own message) and Star or Unstar are offered; Copy, Message info and Star
 * close the menu first.
 */
export function useMenuActions(input: r<MenuActionsInput>) {
  const router = useRouter();
  const { account, chat, chatRef, press, onClose } = input;
  const features = useChatFeatureRead(
    account.connection,
    chat.chatKey,
    chatRef,
  );
  const starred = useMessageStarred(
    account,
    chat.chatKey,
    press.event.messageId,
  );
  const star = useStarMessage(account, chatRef, chat.chatKey);
  const can: MenuCapabilities = {
    canReply: input.canReply,
    canRemember: input.canRemember,
    canForward: forwardable(press.event),
    canInfo: features?.messageInfo === true && press.mine,
    ...(features?.star === true ? { stars: { starred } } : {}),
  };
  return {
    can,
    onCopy: () => {
      onClose();
      void setStringAsync(press.event.text).then(undefined, (error: unknown) =>
        Sentry.captureException(error),
      );
    },
    onForward: () => {
      onClose();
      router.push(forwardRoute(chat, press.event.messageId));
    },
    onInfo: () => {
      onClose();
      router.push(messageInfoRoute(chat, press.event.messageId));
    },
    onStar: () => {
      onClose();
      star.mutate({
        messageId: press.event.messageId,
        partId: press.event.partId,
        starred: !starred,
      });
    },
  };
}
