import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SourceMessageRef } from "@common/contracts/source";

/** What a quick send does, in order: read the message it answers, set the reply and the text, send. */
export type QuickSendSteps = {
  /** The chat takes replies, so the send carries a reply link to the message. */
  readonly canReply: boolean;
  /** The message as a reply target; null when it can no longer be replied to. */
  readReply(event: r<TimelineEvent>): Promise<r<SourceMessageRef> | null>;
  setReply(source: r<SourceMessageRef>): void;
  setText(text: string): void;
  send(): Promise<boolean>;
};

/**
 * The inline group's send button (C137): the first suggestion goes out as a
 * reply to its message, in one explicit tap. The draft takes the reply (an
 * explicit connector reply link, C47, so the message then shows as replied)
 * and the text, and is sent through the outbox like any send, so it is kept
 * and retried the same way. A message that can no longer be replied to is
 * answered without the link; a chat that takes no replies gets the text alone.
 * Resolves whether a send started.
 */
export async function quickSend(
  steps: r<QuickSendSteps>,
  event: r<TimelineEvent>,
  text: string,
): Promise<boolean> {
  const source =
    steps.canReply && !event.removed ? await steps.readReply(event) : null;
  if (source !== null) steps.setReply(source);
  steps.setText(text);
  return steps.send();
}

/**
 * Whether the first suggestion's button may send it: only when the chat sends
 * from this app and the composer is empty or already holds that text, so a
 * draft the person is writing is never replaced and sent in one tap.
 */
export function quickSendable(
  sends: boolean,
  composerText: string,
  first: string | undefined,
): boolean {
  return (
    sends &&
    first !== undefined &&
    (composerText.trim() === "" || composerText === first)
  );
}
