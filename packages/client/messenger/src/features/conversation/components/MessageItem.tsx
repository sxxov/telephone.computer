import type { LocalConnection } from "@common/contracts/connector";
import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { useContext, type ReactElement, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { senderLabel } from "../../../lib/names";
import { Avatar } from "../../../ui/components/Avatar";
import { Sparkle } from "../../../ui/components/Sparkle";
import { useTheme } from "../../../ui/theme/useTheme";
import { useMediaImage } from "../../media/api";
import { TimelineMedia } from "../../media/components/LoadedMedia";
import type { SuggestionScope } from "../../suggestions/api";
import { bubbleView, sparkleTone, type BubbleView } from "../bubble-view";
import { bubbleBudget, type MessageRow as Row } from "../bubbles";
import { MemoriesContext, type ChatMemories } from "../memories";
import { repliedRow } from "../replied";
import type { Replies } from "../replies";
import type { ReplyableTarget } from "../replyable";
import type { MenuPress } from "../message-menu";
import { MessageStateContext } from "../message-state";
import type { SheetOpener } from "../reply-sheet";
import type { ChatRoute } from "../routes";
import { suggestionTarget } from "../targets";
import { Bubble } from "./Bubble";
import { InlineSuggestions } from "./InlineSuggestions";
import { MemorySparkle } from "./MemorySparkle";
import { MessageContextMenu, SelectedReactions } from "./MessageMenu";
import { AVATAR_SIZE, MessageRow, bubbleIndent } from "./MessageRow";
import { SelectedRow } from "./SelectedRow";
import { SwipeToReply } from "./SwipeToReply";
import type { PhotoFrame } from "../../media/components/MessageMedia";

/** What every message row needs of its chat. */
export type ItemEnv = {
  connection: LocalConnection;
  chat: ChatRoute;
  ownId: string;
  replies: Replies;
  senders: ReadonlyMap<string, r<Profile>>;
  /** Replyable messages by source message id (a paid group's listing); empty elsewhere. */
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
  /** The chat sends from this app: the first suggestion can be sent from its button. */
  sends: boolean;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  /** Sends a suggestion as a reply to its message, from its send button. */
  onSend: (event: r<TimelineEvent>, text: string) => void;
  replySheet: SheetOpener;
};

/**
 * The sender's avatar, its photo read from the source once it is on screen.
 * Its initials come from the whole label, the note included, as the chat
 * list's do: a number with the person's own name ("+1 555-010-0006 ~Ben")
 * shows "B", not the "+" of the number.
 */
function SenderAvatar(props: r<{ row: Row; env: ItemEnv }>) {
  const { event } = props.row;
  const profile = props.env.senders.get(event.senderId);
  const image = useMediaImage(props.env.connection, profile?.avatar ?? null);
  return (
    <Avatar
      name={senderLabel(event.senderId, profile).text}
      seed={event.senderId}
      size={AVATAR_SIZE}
      image={image}
    />
  );
}

/** A message that needs a reply, as its inline group around the bubble; null elsewhere. */
function groupFor(row: r<Row>, env: r<ItemEnv>, bubble: r<ReactNode>) {
  const listed = env.replyable.get(row.event.messageId);
  if (listed === undefined || env.scope === null) return null;
  return (
    <InlineSuggestions
      bubble={bubble}
      scope={env.scope}
      target={suggestionTarget(row.event, listed)}
      replied={repliedRow(row.event, env.replies, env.ownId, env.senders)}
      sends={env.sends}
      onFill={env.onFill}
      onSend={(text: string) => env.onSend(row.event, text)}
      replySheet={env.replySheet}
    />
  );
}

/**
 * The bubble with what its long press opens: on iOS the system's context menu
 * around it, with a static copy as the preview; on Android, once it is
 * selected, the reactions above it.
 */
function MenuBubble(
  props: r<{
    env: ItemEnv;
    press: MenuPress;
    selected: boolean;
    bubble: ReactElement;
    preview: ReactElement;
  }>,
) {
  const { env, press } = props;
  if (useTheme().platform === "ios")
    return (
      <MessageContextMenu chat={env.chat} press={press} preview={props.preview}>
        {props.bubble}
      </MessageContextMenu>
    );
  if (!props.selected) return <>{props.bubble}</>;
  return (
    <View>
      <SelectedReactions chat={env.chat} press={press} mine={press.mine} />
      {props.bubble}
    </View>
  );
}

function sparkleFor(
  row: r<Row>,
  view: r<BubbleView>,
  env: r<ItemEnv>,
  memories: r<ChatMemories>,
) {
  const entry = memories.byMessage.get(row.event.messageId);
  if (entry === undefined || entry.count <= 0) return null;
  return (
    <MemorySparkle
      messageId={row.event.messageId}
      tone={sparkleTone(view)}
      memories={entry}
    />
  );
}

/** A sparkle that only shows the count, for the bubble the context menu previews. */
function staticSparkle(
  row: r<Row>,
  view: r<BubbleView>,
  memories: r<ChatMemories>,
) {
  const entry = memories.byMessage.get(row.event.messageId);
  if (entry === undefined || entry.count <= 0) return null;
  return <Sparkle count={entry.count} tone={sparkleTone(view)} />;
}

/**
 * The bubble's width where the system's context menu hosts it (iOS): a native
 * view that sizes to its content, so the bubble is given points, not 78% of a
 * parent that has no width. Nothing elsewhere, where the row's 78% stands.
 */
function useHostedWidth(row: r<Row>): { width?: number } {
  const theme = useTheme();
  const window = useWindowDimensions();
  if (theme.platform !== "ios") return {};
  return {
    width: bubbleBudget({
      windowWidth: window.width,
      sidePadding: theme.space.lg,
      avatarColumn: bubbleIndent(row),
    }),
  };
}

/**
 * One message of the timeline: its bubble (with the memory sparkle drawn from
 * the memories read for the messages on screen), the sender's avatar beside
 * the last bubble of a run in a group, and, for a message that needs a reply,
 * the inline group holding the bubble and its suggestions. A long press opens
 * the message's menu (ui.md 3.3): on iOS the system's context menu on the
 * bubble, with the bubble as its preview; on Android it selects the message,
 * which is highlighted with a checkbox and the reactions above it, while the
 * top app bar takes the actions. A swipe right starts a reply (C137).
 */
export function MessageItem(props: r<{ row: Row; env: ItemEnv }>) {
  const { row, env } = props;
  const theme = useTheme();
  const memories = useContext(MemoriesContext);
  const state = useContext(MessageStateContext);
  const view = bubbleView(row, {
    replies: env.replies,
    senders: env.senders,
    ownId: env.ownId,
    radius: theme.radius,
  });
  const attached = row.event.media !== null && !row.event.removed;
  const media = attached
    ? (frame: r<PhotoFrame>) => (
        <TimelineMedia
          connection={env.connection}
          event={row.event}
          frame={frame}
        />
      )
    : null;
  const press: MenuPress = { event: row.event, mine: row.mine };
  const ios = theme.platform === "ios";
  const hosted = useHostedWidth(row);
  const selected =
    !ios && state.selection?.event.messageId === row.event.messageId;
  const grouped = env.scope !== null && env.replyable.has(row.event.messageId);
  // The reply sheet is up for this message: it floats just over the sheet, lifted, and a tap shrinks the sheet.
  const lifted = env.replySheet.expandedId === row.event.messageId;
  const bubble = (
    <Bubble
      view={view}
      media={media}
      sparkle={sparkleFor(row, view, env, memories)}
      grouped={grouped}
      {...(lifted ? { lifted, onPress: env.replySheet.collapse } : {})}
      {...hosted}
      {...(ios ? {} : { onLongPress: () => state.select(press) })}
    />
  );
  const menuBubble = (
    <MenuBubble
      env={env}
      press={press}
      selected={selected}
      bubble={bubble}
      preview={
        <Bubble
          view={view}
          media={media}
          sparkle={staticSparkle(row, view, memories)}
          {...hosted}
        />
      }
    />
  );
  const group = groupFor(row, env, menuBubble);
  const content = (
    <MessageRow
      row={row}
      avatar={
        row.avatar === "shown" ? <SenderAvatar row={row} env={env} /> : null
      }
      bubble={group ?? menuBubble}
      grouped={group !== null}
    />
  );
  return (
    <SwipeToReply
      enabled={state.canReply && !row.event.removed && !selected}
      onReply={() => state.reply(row.event)}
    >
      {selected ? (
        <SelectedRow mine={row.mine}>{content}</SelectedRow>
      ) : (
        content
      )}
    </SwipeToReply>
  );
}
