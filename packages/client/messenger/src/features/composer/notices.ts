import type { IconName } from "../../ui/icons";
import type { ComposerModel } from "./hooks/useComposer";
import { sendStateText } from "./send-state";

/** A line above the composer: what is wrong or waiting, and whether a tap tries again. */
export type Notice = {
  key: string;
  /** What a refusal or a problem draws as its glyph; the wait is a snackbar, which has none. */
  icon?: IconName;
  /** `warning` waits (the network is out); `destructive` was refused or did not attach. */
  tone: "warning" | "destructive";
  text: string;
  /** A tap delivers the waiting send now. */
  tryNow: boolean;
};

/**
 * What the composer tells the person besides the bubbles' own marks: a send
 * waiting for the network (U05), a send the chat refused, a reply that cannot
 * be written, an attachment that did not attach. A send that went, failed or
 * is on its way is told by its bubble in the timeline, not here.
 */
export function composerNotices(model: r<ComposerModel>): readonly Notice[] {
  const notices: Notice[] = [];
  const { state } = model;
  // A send being handed over is "queued" for a moment too: that is its bubble's clock, not a wait. Only a wait that has held says so, and a notice that came up stays its minimum (`useHeldNotice`).
  if (model.queuedHeld)
    notices.push({
      key: "queued",
      tone: "warning",
      text: "Waiting for network · 1 queued",
      tryNow: true,
    });
  if (state.kind === "not_sent" && state.refused)
    notices.push({
      key: "refused",
      icon: "warning",
      tone: "destructive",
      text: sendStateText(state, model.network) ?? "",
      tryNow: false,
    });
  for (const [key, text] of [
    ["reply", model.replyProblem],
    ["attach", model.attachProblem],
  ] as const)
    if (text !== null)
      notices.push({
        key,
        icon: "warning",
        tone: "destructive",
        text,
        tryNow: false,
      });
  return notices;
}
