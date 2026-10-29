import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ComposerModel } from "../composer/hooks/useComposer";
import type { SuggestionScope } from "../suggestions/api";
import type { SuggestionTarget } from "../suggestions/requests";
import type { ReplyableTarget } from "./replyable";
import type { ReplySheet } from "./reply-sheet";
import { suggestionTarget } from "./targets";

/** What starting a reply changes: the sheet, and the composer's reply context. */
type Steps = {
  sheet: Pick<ReplySheet, "open">;
  composer: Pick<ComposerModel, "canReply" | "selectReply">;
};

/**
 * Opens the reply sheet for a message, and makes the composer reply to it (its
 * reply context reads "Reply to Wei Jie"), when the chat takes replies and
 * the message is still there. Nothing is written or sent.
 */
export function openSheetFor(
  steps: r<Steps>,
  events: readonly r<TimelineEvent>[],
  target: r<SuggestionTarget>,
  ask: boolean,
): void {
  steps.sheet.open(target, ask);
  const event = events.find(
    (candidate: r<TimelineEvent>) => candidate.messageId === target.messageId,
  );
  if (steps.composer.canReply && event !== undefined && !event.removed)
    steps.composer.selectReply(event);
}

/**
 * The menus' Reply and a swipe to reply: the reply sheet for a message that
 * has suggestions (a replyable message in a Space), the reply context alone
 * (and its strip) for any other.
 */
export function replyTo(
  steps: r<Steps>,
  chat: r<{
    events: readonly r<TimelineEvent>[];
    replyable: ReadonlyMap<string, ReplyableTarget>;
    scope: SuggestionScope | null;
  }>,
  event: r<TimelineEvent>,
): void {
  const listed = chat.replyable.get(event.messageId);
  if (listed !== undefined && chat.scope !== null)
    openSheetFor(steps, chat.events, suggestionTarget(event, listed), false);
  else if (steps.composer.canReply && !event.removed)
    steps.composer.selectReply(event);
}

/**
 * A swipe to reply, as WhatsApp's: the message is quoted in the composer's reply strip and the field takes the keyboard (`focusLater` says
 * when: once the strip has come). It opens no
 * sheet (that stays on the inline suggestions and the strip's own control, ui.md 3.4, C150); a chat that takes no reply, or a message
 * that is gone, does nothing.
 */
export function quoteReply(
  composer: Pick<ComposerModel, "canReply" | "selectReply" | "askFocus">,
  event: r<TimelineEvent>,
  focusLater: (focus: () => void) => void,
): void {
  if (!composer.canReply || event.removed) return;
  composer.selectReply(event);
  focusLater(composer.askFocus);
}

/**
 * A tapped suggestion: its whole text goes into the composer and the sheet
 * shrinks back into its strip, which still says what the reply answers. Sending stays an explicit tap on Send
 * (C104), so there is no send here.
 */
export function pickSuggestion(
  text: string,
  steps: r<{ fill: (text: string) => void; close: () => void }>,
): void {
  steps.fill(text);
  steps.close();
}
