import type { ReactElement, ReactNode } from "react";
import { copyText } from "../../../lib/platform/clipboard";
import {
  ContextMenu,
  RiseIn,
  SendAttachment,
  SendRow,
  useBubbleWidth,
  type PhotoFrame,
  type SendOutcome,
} from "../../../ui";
import { useBubbleRadii } from "../bubble-radii";
import { bubbleView, type BubbleView } from "../bubble-view";
import type { MessageRow } from "../bubbles";
import type { Replies } from "../replies";
import { failed, MARK_TEXT, type PendingSend, type SendMark } from "../sends";
import { Bubble } from "./Bubble";
import type { ItemEnv } from "./MessageItem";

/** A send is drawn as risen from the composer only while it is this young: a row scrolled to or recycled later stands in its place. */
const RISE_WITHIN_MS = 2_000;

/** The glyph a send's attachment is named with. */
function attachmentIcon(label: string) {
  if (label.startsWith("Photo")) return "photo" as const;
  return label.startsWith("Location")
    ? ("location" as const)
    : ("document" as const);
}

/** The icon beside the time: the failures have none, they are told under the bubble. */
function statusOf(mark: SendMark): BubbleView["status"] {
  if (mark === "sending") return "sending";
  return mark === "sent" || mark === "unconfirmed" ? "sent" : null;
}

/** The send's bubble: the words it carries (none for an attachment alone), the clock or the check, and what a screen reader says. */
function pendingView(
  base: r<BubbleView>,
  row: r<MessageRow>,
  send: r<PendingSend>,
): BubbleView {
  const text = row.event.text === "" ? null : row.event.text;
  return {
    ...base,
    text,
    status: statusOf(send.mark),
    label: [text ?? send.attachment, base.time, MARK_TEXT[send.mark]]
      .filter((part: string | null) => part !== null && part !== "")
      .join(", "),
  };
}

/** How a send stands, under its bubble; null when it went as planned. */
function outcomeOf(
  send: r<PendingSend>,
  words: string,
  onRetry: () => void,
): SendOutcome | null {
  const failure = failed(send.mark);
  if (!failure && send.mark !== "unconfirmed") return null;
  return {
    text:
      send.mark === "not_sent" && send.retry
        ? "Not sent ·"
        : MARK_TEXT[send.mark],
    failure,
    ...(send.retry
      ? {
          retry: {
            label: "Retry",
            accessibilityLabel: `Retry sending: ${words}`,
            onPress: onRetry,
          },
        }
      : {}),
  };
}

/** The chat's replies with this send's own: a reply send quotes the message it answers from the tap, as its echo will. */
function repliesWith(
  replies: r<Replies>,
  row: r<MessageRow>,
  send: r<PendingSend>,
): Replies {
  if (send.quote === null) return replies;
  return {
    ...replies,
    targetOf: new Map([...replies.targetOf, [row.event.sequence, send.quote]]),
  };
}

/**
 * What a long press on a send offers before the source has echoed it: Copy its words. It is a message of the user's all the same
 * (C150: long-press works on the user's own), though it has no source message yet to react to, reply to or forward.
 */
function CopyMenu(
  props: r<{
    words: string | null;
    id: string;
    corners: r<BubbleView["corners"]>;
    children: ReactElement;
  }>,
) {
  const { words } = props;
  if (words === null) return props.children;
  return (
    <ContextMenu
      id={props.id}
      items={[{ key: "copy", label: "Copy", icon: "copy" }]}
      onSelect={() => void copyText(words)}
      preview={props.children}
      corners={props.corners}
    >
      {props.children}
    </ContextMenu>
  );
}

/**
 * A send of the user's the source has not echoed yet, in its place in the
 * timeline (C150): their bubble with the clock, and under it how it stands
 * when it did not go as planned (U05: "Not sent ·" with Retry, "Couldn't
 * send", or that the source did not confirm it). It has no menu, reactions or
 * reply: it is not a message of the source yet. The echo takes this row's key,
 * so the message that replaces it is drawn in the same place.
 */
export function PendingMessage(
  props: r<{ row: MessageRow; env: ItemEnv; send: PendingSend }>,
) {
  const { row, env, send } = props;
  const radius = useBubbleRadii();
  const base = bubbleView(row, {
    replies: repliesWith(env.replies, row, send),
    senders: env.senders,
    sendersPending: false,
    quotesPending: false,
    radius,
  });
  const view = pendingView(base, row, send);
  const label = send.attachment;
  const media: ((frame: r<PhotoFrame>) => ReactNode) | null =
    label === null
      ? null
      : () => <SendAttachment icon={attachmentIcon(label)} label={label} />;
  const recent = Date.now() - send.at < RISE_WITHIN_MS;
  // Where the system menu hosts the bubble it has no parent to take its share from: the width a bubble may be (`bubbleBudget`).
  const width = useBubbleWidth(false);
  return (
    <RiseIn rise={recent}>
      <SendRow
        gap={
          row.position === "middle" || row.position === "last"
            ? "run"
            : "between"
        }
        failed={failed(send.mark)}
        outcome={outcomeOf(send, view.text ?? label ?? "message", env.onRetry)}
        bubble={
          <CopyMenu
            words={view.text}
            id={row.event.messageId}
            corners={view.corners}
          >
            <Bubble
              view={view}
              media={media}
              sparkle={null}
              {...(width === undefined ? {} : { width })}
            />
          </CopyMenu>
        }
      />
    </RiseIn>
  );
}
