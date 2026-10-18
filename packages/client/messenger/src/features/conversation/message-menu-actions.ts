import * as Sentry from "@sentry/react-native";
import { setStringAsync } from "expo-clipboard";
import { useRouter } from "expo-router";
import { useContext } from "react";
import { MemoriesContext } from "./memories";
import type { MemoryEntry } from "./memory-marks";
import {
  capabilitiesOf,
  menuActions,
  menuMemories,
  reactionPalette,
  type MenuAction,
  type MenuMemories,
  type MenuPress,
  type ReactionPalette,
} from "./message-menu";
import { MessageStateContext } from "./message-state";
import { reactionRequest } from "./reactions";
import { RememberContext } from "./remember";
import {
  actionRoute,
  chatMemoriesRoute,
  sourcesRoute,
  type ChatRoute,
} from "./routes";

/** What one message's menu offers and does; the same on both platforms (the iOS context menu, the Android selection bar). */
export type MessageMenu = {
  readonly actions: readonly MenuAction[];
  readonly palette: ReactionPalette | null;
  readonly memories: MenuMemories | null;
  readonly onAction: (action: MenuAction) => void;
  /** Reacts with an emoji of the palette. */
  readonly onReact: (emoji: string) => void;
  /** Takes the account's reaction back. */
  readonly onRemoveReaction: () => void;
  readonly onOpenMemory: (id: string) => void;
  readonly onViewAllMemories: () => void;
  /** Opens the message's memories in their bottom sheet (Android's selection bar). */
  readonly onShowMemories: () => void;
};

type MenuInput = { chat: ChatRoute; press: MenuPress; onDone: () => void };

/** What one message's menu lists: the actions, the palette, the memories, and whether the message is starred. */
function useMenuContents(press: r<MenuPress>) {
  const state = useContext(MessageStateContext);
  const remember = useContext(RememberContext);
  const { account, byMessage } = useContext(MemoriesContext);
  const { event } = press;
  const starred = state.isStarred(event.messageId);
  return {
    starred,
    palette: reactionPalette(
      state.features,
      state.reactionsOf(event.messageId),
      event.removed,
    ),
    actions: menuActions(
      event,
      capabilitiesOf({
        event,
        mine: press.mine,
        canReply: state.canReply,
        canRemember: remember !== null,
        features: state.features,
        starred,
      }),
    ),
    memories: menuMemories(byMessage.get(event.messageId), account !== null),
  };
}

/**
 * One message's menu: the actions the chat and the account allow, the
 * reactions, the message's memories, and what choosing each does. `onDone` runs
 * after a choice: Android ends its selection; the iOS menu closes itself.
 */
export function useMessageMenu(input: r<MenuInput>): MessageMenu {
  const router = useRouter();
  const state = useContext(MessageStateContext);
  const remember = useContext(RememberContext);
  const { chat, press, onDone } = input;
  const { event } = press;
  const contents = useMenuContents(press);
  const { palette, memories, starred } = contents;
  const react = (emoji: string | null) =>
    state.react({ messageId: event.messageId, partId: event.partId, emoji });
  return {
    actions: contents.actions,
    palette,
    memories,
    onAction: (action: MenuAction) => {
      onDone();
      const opens = actionRoute(action, chat, event.messageId);
      if (opens !== null) {
        router.push(opens);
        return;
      }
      switch (action) {
        case "forward":
        case "info":
        case "select":
          break;
        case "reply":
          state.reply(event);
          break;
        case "copy":
          void setStringAsync(event.text).then(undefined, (error: unknown) =>
            Sentry.captureException(error),
          );
          break;
        case "remember":
          remember?.start(event.messageId);
          break;
        case "star":
        case "unstar":
          state.star({
            messageId: event.messageId,
            partId: event.partId,
            starred: !starred,
          });
          break;
      }
    },
    onReact: (emoji: string) => {
      onDone();
      react(reactionRequest(emoji, palette?.own ?? null));
    },
    onRemoveReaction: () => {
      onDone();
      react(null);
    },
    onOpenMemory: (id: string) => {
      onDone();
      const entry = memories?.entries.find(
        (candidate: r<MemoryEntry>) => candidate.id === id,
      );
      router.push(sourcesRoute(id, entry?.ownerId ?? null));
    },
    onViewAllMemories: () => {
      onDone();
      router.push(chatMemoriesRoute(chat));
    },
    onShowMemories: () => {
      onDone();
      state.openMemories(event.messageId);
    },
  };
}
