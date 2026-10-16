import type { LocalConnection } from "@common/contracts/connector";
import type { Profile } from "@common/contracts/native/read-model";
import { useContext, useRef } from "react";
import type { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { Sparkle } from "../../../ui/components/Sparkle";
import { useTheme } from "../../../ui/theme/useTheme";
import { useMediaImage } from "../../media/api";
import { TimelineMedia } from "../../media/components/LoadedMedia";
import type { SuggestionScope } from "../../suggestions/api";
import { bubbleView, sparkleOnDark, type BubbleView } from "../bubble-view";
import type { MessageRow as Row } from "../bubbles";
import { MemoriesContext, type ChatMemories } from "../memories";
import { memoryQuery } from "../memory-marks";
import { repliedRow } from "../replied";
import type { Replies } from "../replies";
import type { ReplyableTarget } from "../replyable";
import type { MenuPress } from "../message-menu";
import type { SheetOpener } from "../reply-sheet";
import type { ChatRoute } from "../routes";
import { labelMain, senderLabel } from "../senders";
import { suggestionTarget } from "../targets";
import { Bubble } from "./Bubble";
import { InlineSuggestions } from "./InlineSuggestions";
import { MemorySparkle } from "./MemorySparkle";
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
  /** A long press on a bubble: the long-press menu opens over it. */
  onMessageMenu: (press: r<MenuPress>) => void;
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
      query={memoryQuery(row.event.text)}
      chat={env.chat}
      light={sparkleOnDark(view)}
      memories={entry}
    />
  );
}

/** A sparkle that only shows the count, for the bubble the long-press menu lifts. */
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
 * One message of the timeline: its bubble (with the memory sparkle drawn from
 * the memories read for the messages on screen), the sender's avatar beside
 * the last bubble of a run in a group, and, under a message that needs a
 * reply, the inline suggestion card. A long press measures the bubble and
 * opens the long-press menu, which lifts a copy of it where it is.
 */
export function MessageItem(props: r<{ row: Row; env: ItemEnv }>) {
  const { row, env } = props;
  const theme = useTheme();
  const memories = useContext(MemoriesContext);
  const bubbleRef = useRef<View>(null);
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
  const openMenu = () =>
    bubbleRef.current?.measureInWindow(
      (x: number, y: number, width: number, height: number) =>
        env.onMessageMenu({
          event: row.event,
          mine: row.mine,
          rect: { x, y, width, height },
          indent: bubbleIndent(row),
          lift: () => (
            <Bubble
              view={view}
              media={media}
              sparkle={staticSparkle(row, view, memories)}
            />
          ),
        }),
    );
  return (
    <MessageRow
      row={row}
      avatar={
        row.avatar === "shown" ? <SenderAvatar row={row} env={env} /> : null
      }
      bubble={
        <Bubble
          view={view}
          media={media}
          sparkle={sparkleFor(row, view, env, memories)}
          onLongPress={openMenu}
          viewRef={bubbleRef}
        />
      }
      below={cardFor(row, env)}
    />
  );
}
