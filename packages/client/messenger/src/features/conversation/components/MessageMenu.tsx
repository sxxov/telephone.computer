import * as Sentry from "@sentry/react-native";
import { setStringAsync } from "expo-clipboard";
import { useRouter } from "expo-router";
import { Fragment, useContext, useState } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MENU_MEMORIES_SHOWN } from "../../../limits";
import type { Layout } from "../../../ui/components/layout";
import { SPACE } from "../../../ui/theme/scale";
import { useChatSpaces } from "../../memories/search-api";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { MemoriesContext } from "../memories";
import {
  menuActions,
  placeMenu,
  type MenuCapabilities,
  type MenuPress,
} from "../message-menu";
import { memoryEntries, memoryQuery } from "../memory-marks";
import { useOwnedTexts } from "../owned-texts";
import { RememberContext, type Remember } from "../remember";
import { rememberRow, requestOf } from "../remember-row";
import { chatMemoriesRoute, sourcesRoute, type ChatRoute } from "../routes";
import { useRememberRequest } from "../../memories/remember";
import { MemoriesGroup } from "./MemoriesGroup";
import { MessageMenuView } from "./MessageMenuView";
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
      onUndo={(memoryId: string) => {
        if (requestId !== null) remember.undo(messageId, requestId, memoryId);
      }}
    />
  );
}

/** The message's memories, with their text where this phone can read it; nothing when it has none. */
function MemoriesHost(props: r<MenuHostProps & { layout: Layout }>) {
  const { account, chatKey, byMessage } = useContext(MemoriesContext);
  const found = byMessage.get(props.press.event.messageId);
  if (account === null || found === undefined || found.count <= 0) return null;
  return (
    <MemoriesBody
      {...props}
      account={account}
      chatKey={chatKey}
      ids={found.memoryIds.slice(0, MENU_MEMORIES_SHOWN)}
      count={found.count}
    />
  );
}

function MemoriesBody(
  props: r<
    MenuHostProps & {
      account: ReadyAccount;
      chatKey: string;
      ids: readonly string[];
      count: number;
      layout: Layout;
    }
  >,
) {
  const router = useRouter();
  const owned = useOwnedTexts(
    props.account,
    props.chatKey,
    memoryQuery(props.press.event.text),
    props.ids,
  );
  return (
    <MemoriesGroup
      layout={props.layout}
      entries={memoryEntries(props.ids, owned, MENU_MEMORIES_SHOWN)}
      count={props.count}
      onOpenMemory={(id: string) => {
        props.onClose();
        router.push(sourcesRoute(props.chat, id));
      }}
      onViewAll={() => {
        props.onClose();
        router.push(chatMemoriesRoute(props.chat));
      }}
    />
  );
}

export type MessageMenuProps = MenuHostProps & {
  /** The chat sends from this app, so Reply is offered. */
  canReply: boolean;
  /** Reply to the message: the composer's reply context and, in a Space, the reply sheet. */
  onReply: (press: r<MenuPress>) => void;
};

/**
 * The long-press menu of one message. It lists Reply, Copy and Remember this
 * as far as the chat and the account allow, and the message's memories; the
 * lifted bubble stays where it was pressed.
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
