import type { LocalConnection } from "@common/contracts/connector";
import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { useContext } from "react";
import { Avatar } from "../../../ui/components/Avatar";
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
import type { ReplySheet } from "../reply-sheet";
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
  replySheet: ReplySheet;
  /** A long press on a bubble. */
  onMessageMenu: (event: r<TimelineEvent>) => void;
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

/**
 * One message of the timeline: its bubble (with the memory sparkle drawn from
 * the memories read for the messages on screen), the sender's avatar beside
 * the last bubble of a run in a group, and, under a message that needs a
 * reply, the inline suggestion card.
 */
export function MessageItem(props: r<{ row: Row; env: ItemEnv }>) {
  const { row, env } = props;
  const theme = useTheme();
  const memories = useContext(MemoriesContext);
  const view = bubbleView(row, {
    replies: env.replies,
    senders: env.senders,
    ownId: env.ownId,
    radius: theme.radius,
  });
  const attached = row.event.media !== null && !row.event.removed;
  return (
    <MessageRow
      row={row}
      avatar={
        row.avatar === "shown" ? <SenderAvatar row={row} env={env} /> : null
      }
      bubble={
        <Bubble
          view={view}
          media={
            attached
              ? (frame: r<PhotoFrame>) => (
                  <TimelineMedia
                    connection={env.connection}
                    event={row.event}
                    frame={frame}
                  />
                )
              : null
          }
          sparkle={sparkleFor(row, view, env, memories)}
          onLongPress={() => env.onMessageMenu(row.event)}
        />
      }
      below={cardFor(row, env)}
    />
  );
}
