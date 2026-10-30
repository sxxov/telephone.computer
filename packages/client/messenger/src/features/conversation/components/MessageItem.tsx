import type { LocalConnection } from "@common/contracts/connector";
import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import {
  useContext,
  useEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { senderLabel } from "../../../lib/names";
import {
  Avatar,
  MessageRow,
  SelectedRow,
  Sparkle,
  SwipeToReply,
  useBubbleWidth,
  type PhotoFrame,
} from "../../../ui";
import { useMediaImage } from "../../media/api";
import { TimelineMedia } from "./LoadedMedia";
import type { SuggestionScope } from "../../suggestions/api";
import { useBubbleRadii } from "../bubble-radii";
import type { PendingSend } from "../sends";
import { bubbleView, sparkleTone, type BubbleView } from "../bubble-view";
import type { MessageRow as Row } from "../bubbles";
import { MemoriesContext, type ChatMemories } from "../memories";
import { repliedRow } from "../replied";
import type { Replies } from "../replies";
import type { ReplyableTarget } from "../replyable";
import type { MenuPress } from "../message-menu";
import { MessageStateContext } from "../message-state";
import type { SheetOpener } from "../reply-sheet";
import type { ChatRoute } from "../routes";
import { suggestionTarget } from "../targets";
import { reactionsViewId } from "../view-ids";
import { Bubble } from "./Bubble";
import { InlineSuggestions } from "./InlineSuggestions";
import { hasGroupWidth } from "../group-width";
import { MemorySparkle } from "./MemorySparkle";
import { MessageContextMenu, SelectedReactions } from "./MessageMenu";
import { PendingMessage } from "./PendingMessage";

/** What every message row needs of its chat. */
export type ItemEnv = {
  connection: LocalConnection;
  chat: ChatRoute;
  replies: Replies;
  senders: ReadonlyMap<string, r<Profile>>;
  /** The senders' profiles are still being read: a sender with none yet shows a name placeholder, never their source id (C146). */
  sendersPending: boolean;
  /** The messages the replies quote are still being read: an unresolved quote is a placeholder, not "an earlier message" (V20). */
  quotesPending: boolean;
  /** Replyable messages by source message id (a paid group's listing); empty elsewhere. */
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
  /** Fills the composer with a suggestion, as a reply to its message; it never sends (C104). */
  onFill: (event: r<TimelineEvent>, text: string) => void;
  replySheet: SheetOpener;
  /** The user's sends the source has not echoed, by row key: their rows are the sends', not messages' (`PendingMessage`). */
  pending: ReadonlyMap<string, PendingSend>;
  /** Sends the draft again (Retry under a send that did not go). */
  onRetry: () => void;
  /** A message's inline group arrived after its row was drawn: the list glides to its new end instead of jumping there (C146). */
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
  // A profile still being read draws the plate of a photo that is on its way, not initials of the id's letters (C146).
  const waiting = profile === undefined && props.env.sendersPending;
  return (
    <Avatar
      size="inline"
      name={senderLabel(event.senderId, profile).text}
      {...(image.uri === null ? {} : { photo: image.uri })}
      {...(waiting ? { photoPending: true } : {})}
      onPhotoError={image.onError}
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
      replied={repliedRow(
        row.event,
        env.replies,
        env.senders,
        env.sendersPending,
      )}
      onFill={(text: string) => env.onFill(row.event, text)}
      replySheet={env.replySheet}
    />
  );
}

/**
 * The bubble with what its long press opens: the context menu around it (iOS
 * draws the system menu with the bubble as its preview; Android leaves the
 * long press to the bubble, which selects it). Once it is selected, the
 * reactions above it are the selected row's (`SelectedRow`), not the bubble's:
 * the bubble's slot is a line, and they stood beside it there.
 */
function MenuBubble(
  props: r<{
    env: ItemEnv;
    press: MenuPress;
    bubble: ReactElement;
    preview: ReactElement;
    /** The bubble's four corners: the menu lifts it in them. */
    corners: r<BubbleView["corners"]>;
  }>,
) {
  const { env, press } = props;
  return (
    <MessageContextMenu
      chat={env.chat}
      press={press}
      preview={props.preview}
      corners={props.corners}
    >
      {props.bubble}
    </MessageContextMenu>
  );
}

/** A selected message's row (Android's selection mode): the message, with the reactions above it when the chat's source takes them; any other row as it is. */
function Selected(
  props: r<{
    on: boolean;
    row: Row;
    env: ItemEnv;
    press: MenuPress;
    children: ReactElement;
  }>,
) {
  const { row, env, press } = props;
  if (!props.on) return props.children;
  return (
    <SelectedRow
      mine={row.mine}
      avatar={row.avatar !== "none"}
      above={
        <SelectedReactions chat={env.chat} press={press} mine={press.mine} />
      }
    >
      {props.children}
    </SelectedRow>
  );
}

/** The memory sparkle of a message with memories: a button that opens them, or (`still`) the count alone. */
function sparkleFor(
  row: r<Row>,
  view: r<BubbleView>,
  memories: r<ChatMemories>,
  still: boolean,
) {
  const entry = memories.byMessage.get(row.event.messageId);
  if (entry === undefined || entry.count <= 0) return null;
  if (still) return <Sparkle count={entry.count} tone={sparkleTone(view)} />;
  return (
    <MemorySparkle
      messageId={row.event.messageId}
      tone={sparkleTone(view)}
      memories={entry}
    />
  );
}

/** The message's attachment as the bubble draws it, in the frame the bubble gives it; null for a message with none, or a removed one. */
function mediaFor(row: r<Row>, env: r<ItemEnv>) {
  if (row.event.media === null || row.event.removed) return null;
  return (frame: r<PhotoFrame>) => (
    <TimelineMedia
      connection={env.connection}
      event={row.event}
      frame={frame}
    />
  );
}

/** The room above a row: a bubble that follows another of its run sits close under it. */
function gapOf(row: r<Row>): "run" | "between" {
  return row.position === "middle" || row.position === "last"
    ? "run"
    : "between";
}

/**
 * One message of the timeline: its bubble (with the memory sparkle drawn from
 * the memories read for the messages on screen), the sender's avatar beside
 * the last bubble of a run in a group, and, for a message that needs a reply,
 * the inline group holding the bubble and its suggestions. A long press opens
 * the message's menu (ui.md 3.3): on iOS the system's context menu with the
 * bubble as its preview; on Android it selects the message, which is
 * highlighted with a checkbox and the reactions above it, while the top app
 * bar takes the actions. A swipe right starts a reply (C137).
 */
function ConfirmedItem(props: r<{ row: Row; env: ItemEnv }>) {
  const { row, env } = props;
  const memories = useContext(MemoriesContext);
  // The memories are a server read that may answer after the bubble was drawn: a sparkle that arrives then fades in at its place, and one that was known at the first draw is there at once (V9).
  const late = useRef(memories.pending).current;
  const state = useContext(MessageStateContext);
  const view = bubbleView(row, {
    replies: env.replies,
    senders: env.senders,
    sendersPending: env.sendersPending,
    quotesPending: env.quotesPending,
    radius: useBubbleRadii(),
  });
  const media = mediaFor(row, env);
  const press: MenuPress = { event: row.event, mine: row.mine };
  const grouped = env.scope !== null && env.replyable.has(row.event.messageId);
  // A message that heads an inline group is the group's width wherever it is drawn (the group, or alone while the reply sheet is up), so it never sets again.
  // Every incoming bubble where a Space answers has the group's width, exactly, from its first paint (`hasGroupWidth`): a group arriving later (its targets read after the page) adds height and re-wraps nothing, and a one-line bubble does not widen to the group's width in one frame.
  const wide = hasGroupWidth(row, grouped, env.scope !== null);
  const width = useBubbleWidth(row.avatar !== "none", wide);
  const atGroupWidth = grouped || (wide && width !== undefined);
  const hosted = width === undefined ? {} : { width };
  const selected = state.selection?.event.messageId === row.event.messageId;
  // The reply sheet is up for this message: the timeline holds it over the sheet, and a tap shrinks the sheet.
  const lifted = env.replySheet.expandedId === row.event.messageId;
  const bubble = (
    <Bubble
      view={view}
      media={media}
      sparkle={sparkleFor(row, view, memories, false)}
      sparkleLate={late}
      grouped={atGroupWidth}
      onLongPress={() => state.select(press)}
      {...(lifted ? { onPress: env.replySheet.collapse } : {})}
      {...hosted}
    />
  );
  const menuBubble = (
    <MenuBubble
      env={env}
      press={press}
      bubble={bubble}
      corners={view.corners}
      preview={
        <Bubble
          view={view}
          media={media}
          sparkle={sparkleFor(row, view, memories, true)}
          grouped={atGroupWidth}
          {...hosted}
        />
      }
    />
  );
  const group = groupFor(row, env, menuBubble);
  const content = (
    <MessageRow
      reactionsId={reactionsViewId(row.event.messageId)}
      mine={row.mine}
      avatar={row.avatar}
      gap={gapOf(row)}
      photo={
        row.avatar === "shown" ? <SenderAvatar row={row} env={env} /> : null
      }
      bubble={group ?? menuBubble}
      grouped={group !== null}
      reactions={state.reactionsOf(row.event.messageId)}
    />
  );
  return (
    <SwipeToReply
      enabled={state.canReply && !row.event.removed && !selected}
      onReply={() => state.quote(row.event)}
    >
      <Selected on={selected} row={row} env={env} press={press}>
        {content}
      </Selected>
    </SwipeToReply>
  );
}

/**
 * One row of the timeline: a message of the source, or a send of the user's
 * the source has not echoed yet, which holds its place at the end of the list
 * from the tap (C150).
 */
export function MessageItem(props: r<{ row: Row; env: ItemEnv }>) {
  const send = props.env.pending.get(props.row.key);
  return send === undefined ? (
    <ConfirmedItem {...props} />
  ) : (
    <PendingMessage row={props.row} env={props.env} send={send} />
  );
}
