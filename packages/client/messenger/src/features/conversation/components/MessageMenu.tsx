import { useContext, useEffect, useState, type ReactElement } from "react";
import { REMEMBER_NOTICE_MS } from "../../../limits";
import { useTheme } from "../../../ui/theme/useTheme";
import { usePaidAccount } from "../../groups/api";
import { useRememberRequest } from "../../memories/remember";
import { useChatSpaces } from "../../memories/search-api";
import type { MenuPress } from "../message-menu";
import { useMessageMenu } from "../message-menu-actions";
import { MessageStateContext } from "../message-state";
import { RememberContext, type Remember } from "../remember";
import { latestAsked, rememberRow, requestOf } from "../remember-row";
import type { ChatRoute } from "../routes";
import { MessageMenuView } from "./MessageMenuView";
import { ReactionsRow } from "./ReactionsRow";
import { RememberRowView } from "./RememberRowView";

/** A choice in the iOS menu closes the menu itself, so there is nothing to end. */
const NOTHING = (): void => undefined;

/**
 * The iOS long-press menu of one message: the system's context menu on the
 * bubble, with the actions the chat and the account allow, the reactions, and
 * the message's memories (see `MessageMenuView`).
 */
export function MessageContextMenu(
  props: r<{
    chat: ChatRoute;
    press: MenuPress;
    /** The bubble as the menu previews it. */
    preview: ReactElement;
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
    >
      {props.children}
    </MessageMenuView>
  );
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
      choices={menu.palette.choices}
      own={menu.palette.own}
      onReact={menu.onReact}
      layout={{
        alignSelf: props.mine ? "flex-end" : "flex-start",
        marginBottom: 6,
      }}
    />
  );
}

/** Whether the notice has told its outcome and should go: true once `REMEMBER_NOTICE_MS` has passed since `key` settled. */
function useGone(key: string, settled: boolean, enabled: boolean): boolean {
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !settled) return undefined;
    const timer = setTimeout(() => setGone(key), REMEMBER_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [key, settled, enabled]);
  return gone === key;
}

function Told(
  props: r<{ remember: Remember; chat: ChatRoute; bottom: number }>,
) {
  const { remember } = props;
  const ios = useTheme().platform === "ios";
  const messageId = latestAsked(remember.ledger);
  const entry = messageId === null ? undefined : remember.ledger.get(messageId);
  const requestId = requestOf(entry);
  const request = useRememberRequest(remember.account, requestId);
  const spaceOf = useChatSpaces(usePaidAccount());
  const row = rememberRow(entry, request.progress);
  const settled =
    row.kind === "saved" || row.kind === "nothing" || row.kind === "failed";
  // Android's snackbar keeps its own time.
  const gone = useGone(`${String(messageId)}:${row.kind}`, settled, ios);
  if (messageId === null || gone) return null;
  return (
    <RememberRowView
      row={row}
      space={spaceOf(props.chat.chatKey)}
      bottom={props.bottom}
      onRemember={() => remember.start(messageId)}
      onUndo={(memoryId: string) =>
        remember.undo(messageId, requestId, memoryId)
      }
    />
  );
}

/**
 * What Remember this tells once the menu has closed: the last message asked
 * about, as a notice above the composer on iOS and a snackbar on Android,
 * with Undo (see `RememberRowView`). Nothing without a signed-in account.
 */
export function RememberNotice(props: r<{ chat: ChatRoute; bottom: number }>) {
  const remember = useContext(RememberContext);
  if (remember === null) return null;
  return <Told remember={remember} chat={props.chat} bottom={props.bottom} />;
}
