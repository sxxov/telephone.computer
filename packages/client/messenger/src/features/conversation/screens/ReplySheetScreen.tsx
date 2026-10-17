import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLocalStores } from "../../../db/stores";
import type { DraftStore } from "../../../data/drafts";
import { useLinkedAccounts } from "../../connections/api";
import { useGroupView } from "../../groups/hooks/useGroupView";
import { useNotificationFocus } from "../../push/api";
import type { SuggestionTarget } from "../../suggestions/requests";
import {
  useConversationTarget,
  useTimeline,
  type ConversationTarget,
} from "../api";
import { ReplySheetBody } from "../components/ReplySheetBody";
import { sheetMessage } from "../replied";
import {
  useLeaveSheetWhenGone,
  useSheetActions,
  useSheetState,
} from "../reply-sheet";

/**
 * The last message the sheet showed, kept while the system sheet slides away:
 * the sheet's state is closed the moment a suggestion is picked, but its
 * content is on screen until the animation ends.
 */
function useHeld(
  target: r<SuggestionTarget> | null,
): r<SuggestionTarget> | null {
  const last = useRef<r<SuggestionTarget> | null>(null);
  if (target !== null) last.current = target;
  return target ?? last.current;
}

type SheetProps = {
  chat: ConversationTarget;
  drafts: DraftStore;
  /** The Space the chat is open in: suggestions are a Space's. */
  groupId: string;
};

/** The half sheet of the open message, once the chat, the Space and the draft store are known. */
function Sheet(props: r<SheetProps>) {
  const { chat, drafts, groupId } = props;
  const { chatKey } = chat;
  const router = useRouter();
  const state = useSheetState(chatKey);
  const actions = useSheetActions({
    chatKey,
    network: chat.connection.network,
  });
  const keyboard = useKeyboardState((current) => current.isVisible);
  const linked = chat.chat;
  const timeline = useTimeline(linked?.account.connection ?? null, chatKey);
  const held = useHeld(state.target);
  // A sheet that opens with nothing set (the strip was closed meanwhile) has nothing to show.
  const empty = useRef(state.target === null);
  useEffect(() => {
    if (empty.current) router.back();
  }, [router]);
  const scope = useMemo(
    () =>
      linked === null
        ? null
        : {
            groupId,
            chatKey,
            connection: linked.account.connection,
            chat: linked.ref,
          },
    [groupId, chatKey, linked],
  );
  if (held === null || linked === null || scope === null) return null;
  const { replied } = sheetMessage(held.messageId, {
    events: timeline.events,
    replies: timeline.replies,
    ownId: linked.account.accountId,
    senders: timeline.senders,
  });
  return (
    <ReplySheetBody
      scope={scope}
      target={held}
      replied={replied}
      drafts={drafts}
      refine={state.refine}
      keyboard={keyboard}
      // The draft the composer shows: the sheet writes it where the composer reads it.
      onFill={(text: string) =>
        void drafts.setText(
          linked.account.connection.connectionId,
          linked.ref,
          text,
        )
      }
      onClose={actions.close}
      onOpenRefine={() => actions.open(held, true)}
    />
  );
}

/**
 * The reply sheet (`/reply-sheet`, ui.md 3.4): the platform's own half sheet
 * over the conversation, which stays usable behind it. The route holds its
 * detents (`REPLY_SHEET`); the screen is a screen of its own over the
 * conversation, so it keeps that chat's notification focus itself (the
 * conversation below is no longer the focused screen), and when the system
 * takes it away (a drag down, Back) the strip is what is left.
 */
export function ReplySheetScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const chat = useConversationTarget(params, linked.accounts);
  const view = useGroupView();
  const chatKey = chat?.chatKey ?? null;
  useNotificationFocus(chatKey);
  useLeaveSheetWhenGone(chatKey);
  return (
    <View
      style={{
        flex: 1,
        // iOS 26's glass shows through the transparent screen; Android's sheet is a surface.
        backgroundColor:
          theme.platform === "ios" ? "transparent" : theme.colors.surfaceSheet,
      }}
    >
      {chat === null ||
      stores.data === undefined ||
      view.kind !== "paid" ? null : (
        <Sheet chat={chat} drafts={stores.data.drafts} groupId={view.groupId} />
      )}
    </View>
  );
}
