import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../../lib/network";
// The dialog service's own module: a plain module, so the factories load without the kit's views.
import type { ConfirmOptions } from "../../ui/overlays/dialogs";
import { clearMessage, type MemoryCount } from "./memory-count";
import { removeFromSpaceText } from "./text";

/** The question before the chat's memories are invalidated: they are no longer used for suggestions. */
export function clearMemoriesQuestion(
  count: r<MemoryCount>,
  title: string,
): ConfirmOptions {
  return {
    title: "Clear all memories?",
    message: clearMessage(count, title),
    confirmLabel: "Clear",
    tone: "destructive",
  };
}

/** The question before the chat stops being shared with its Space. */
export function removeFromSpaceQuestion(spaceName: string): ConfirmOptions {
  return {
    title: "Remove from Space?",
    message: removeFromSpaceText(spaceName),
    confirmLabel: "Remove",
    tone: "destructive",
  };
}

/** The question before the person leaves a group on its source app. */
export function exitQuestion(
  title: string,
  network: SourceNetwork,
): ConfirmOptions {
  return {
    title: `Exit ${title}?`,
    message: `You will leave this group on ${networkLabel(network)} and stop receiving its messages.`,
    confirmLabel: "Exit",
    tone: "destructive",
  };
}

/** The question before a group is reported to its source app. */
export function reportQuestion(network: SourceNetwork): ConfirmOptions {
  return {
    title: "Report this group?",
    message: `The report goes to ${networkLabel(network)}. Nobody in the group is told.`,
    confirmLabel: "Report",
    tone: "destructive",
  };
}
