import type { LocalConnection } from "@common/contracts/connector";
import type { Profile } from "@common/contracts/native/read-model";
import { useContext } from "react";
import { useWindowDimensions, View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { Sparkle } from "../../../ui/components/Sparkle";
import { useTheme } from "../../../ui/theme/useTheme";
import { useMediaImage } from "../../media/api";
import { TimelineMedia } from "../../media/components/LoadedMedia";
import type { SuggestionScope } from "../../suggestions/api";
import { bubbleView, sparkleOnDark, type BubbleView } from "../bubble-view";
import { bubbleBudget, type MessageRow as Row } from "../bubbles";
import { MemoriesContext, type ChatMemories } from "../memories";
import { repliedRow } from "../replied";
import type { Replies } from "../replies";
import type { ReplyableTarget } from "../replyable";
import type { MenuPress } from "../message-menu";
import { MessageStateContext } from "../message-state";
import type { SheetOpener } from "../reply-sheet";
import type { ChatRoute } from "../routes";
import { labelMain, senderLabel } from "../senders";
import { suggestionTarget } from "../targets";
import { Bubble } from "./Bubble";
import { InlineSuggestions } from "./InlineSuggestions";
import { MemorySparkle } from "./MemorySparkle";
import { MessageContextMenu, SelectedReactions } from "./MessageMenu";
import { AVATAR_SIZE, MessageRow, bubbleIndent } from "./MessageRow";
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
  onPick: (text: string) => void;
  replySheet: SheetOpener;
};

/** The sender's avatar, its photo read from the source once it is on screen. */
function SenderAvatar(props: r<{ row: Row; env: ItemEnv }>) {
  const { event } = props.row;
  const profile = props.env.senders.get(event.senderId);
  const image = useMediaImage(props.env.connection, profile?.avatar ?? null);
  return (
    <Avatar
      name={labelMain(senderLabel(event.senderId, profile))}
      seed={event.senderId}
      size={AVATAR_SIZE}
      image={image}
    />
  );
}

/** The card under a message that needs a reply; null elsewhere. */
function cardFor(row: r<Row>, env: r<ItemEnv>) {
  const listed = env.replyable.get(row.event.messageId);
  if (listed === undefined || env.scope === null) return null;
  return (
    <InlineSuggestions
      scope={env.scope}
      target={suggestionTarget(row.event, listed)}
      replied={repliedRow(row.event, env.replies, env.ownId, env.senders)}
      indent={bubbleIndent(row)}
      onPick={env.onPick}
      replySheet={env.replySheet}
    />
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
      chat={env.chat}
      light={sparkleOnDark(view)}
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
  return (
    <Sparkle
      count={entry.count}
      tone={sparkleOnDark(view) ? "onBubble" : "tint"}
    />
  );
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
 * the last bubble of a run in a group, and, under a message that needs a
 * reply, the inline suggestion card. A long press opens the message's menu
 * (ui.md 3.3): on iOS the system's context menu on the bubble, with the bubble
 * as its preview; on Android it selects the message, which is highlighted with
 * the reactions above it, while the top app bar takes the actions.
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
  const bubble = (
    <Bubble
      view={view}
      media={media}
      sparkle={sparkleFor(row, view, env, memories)}
      {...hosted}
      {...(ios ? {} : { onLongPress: () => state.select(press) })}
    />
  );
  return (
    <View
      style={selected ? { backgroundColor: theme.colors.tintContainer } : null}
    >
      <MessageRow
        row={row}
        avatar={
          row.avatar === "shown" ? <SenderAvatar row={row} env={env} /> : null
        }
        bubble={
          ios ? (
            <MessageContextMenu
              chat={env.chat}
              press={press}
              preview={
                <Bubble
                  view={view}
                  media={media}
                  sparkle={staticSparkle(row, view, memories)}
                  {...hosted}
                />
              }
            >
              {bubble}
            </MessageContextMenu>
          ) : selected ? (
            <View>
              <SelectedReactions
                chat={env.chat}
                press={press}
                mine={row.mine}
              />
              {bubble}
            </View>
          ) : (
            bubble
          )
        }
        below={cardFor(row, env)}
      />
    </View>
  );
}
