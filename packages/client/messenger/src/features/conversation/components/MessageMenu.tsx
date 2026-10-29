import { useContext, type ReactElement } from "react";
import { ReactionsRow } from "../../../ui";
import { usePaidAccount } from "../../groups/api";
import { useRememberRequest } from "../../memories/remember";
import { useChatSpaces } from "../../memories/search-api";
import { moreReactions, reactionOptions } from "../context-items";
import type { BubbleView } from "../bubble-view";
import type { MenuPress } from "../message-menu";
import { useMessageMenu, type MessageMenu } from "../message-menu-actions";
import { MessageStateContext } from "../message-state";
import { RememberContext, type Remember } from "../remember";
import { latestAsked, rememberRow, requestOf } from "../remember-row";
import {
  useRememberSnackbar,
  useSnackbarAboveComposer,
} from "../remember-notice";
import type { ChatRoute } from "../routes";
import { MessageMenuView } from "./MessageMenuView";

/** A choice in the iOS menu closes the menu itself, so there is nothing to end. */
const NOTHING = (): void => undefined;

/**
 * The iOS long-press menu of one message: the kit's context menu on the
 * bubble, with the actions the chat and the account allow, the reactions, and
 * the message's memories (see `MessageMenuView`).
 */
export function MessageContextMenu(
  props: r<{
    chat: ChatRoute;
    press: MenuPress;
    /** The bubble as the menu previews it. */
    preview: ReactElement;
    /** The bubble's four corners: the menu lifts it in them. */
    corners: r<BubbleView["corners"]>;
    /** The bubble in the timeline. */
    children: ReactElement;
  }>,
) {
  const menu = useMessageMenu({
    chat: props.chat,
    press: props.press,
    onDone: NOTHING,
  });
  return (
    <MessageMenuView
      menu={menu}
      id={props.press.event.messageId}
      preview={props.preview}
      corners={props.corners}
    >
      {props.children}
    </MessageMenuView>
  );
}

/** The "+" of the palette as the row takes it: nothing where the chat's source takes only the six. */
function moreProp(menu: r<MessageMenu>) {
  const more = moreReactions(menu);
  return more === undefined ? {} : { more };
}

/**
 * The reactions above the selected message on Android, when the chat's source
 * takes them: the account's own is shown picked, and a tap reacts or takes it
 * back and ends the selection.
 */
export function SelectedReactions(
  props: r<{ chat: ChatRoute; press: MenuPress; mine: boolean }>,
) {
  const state = useContext(MessageStateContext);
  const menu = useMessageMenu({
    chat: props.chat,
    press: props.press,
    onDone: () => state.select(null),
  });
  if (menu.palette === null) return null;
  return (
    <ReactionsRow
      options={reactionOptions(menu.palette)}
      onReact={menu.onReact}
      {...moreProp(menu)}
      layout={{
        align: props.mine ? "end" : "start",
        margin: { bottom: "item" },
      }}
    />
  );
}

function Told(props: r<{ remember: Remember; chat: ChatRoute }>) {
  const { remember } = props;
  const messageId = latestAsked(remember.ledger);
  const entry = messageId === null ? undefined : remember.ledger.get(messageId);
  const requestId = requestOf(entry);
  const request = useRememberRequest(remember.account, requestId);
  const spaceOf = useChatSpaces(usePaidAccount());
  useRememberSnackbar({
    row: rememberRow(entry, request.progress),
    space: spaceOf(props.chat.chatKey),
    onRemember: () => {
      if (messageId !== null) remember.start(messageId);
    },
    onUndo: (memoryId: string) => {
      if (messageId !== null) remember.undo(messageId, requestId, memoryId);
    },
  });
  return null;
}

/**
 * What Remember this tells once the menu has closed: the outcome of the last
 * message asked about, on the app's snackbar with Undo (see
 * `useRememberSnackbar`). It draws nothing itself, and tells nothing without a
 * signed-in account. While the conversation is up, snackbars rest above the
 * composer, `bottom` up from the window's edge, not over it.
 */
export function RememberNotice(props: r<{ chat: ChatRoute; bottom: number }>) {
  const remember = useContext(RememberContext);
  useSnackbarAboveComposer(props.bottom);
  if (remember === null) return null;
  return <Told remember={remember} chat={props.chat} />;
}
