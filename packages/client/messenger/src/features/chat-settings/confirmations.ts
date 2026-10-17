import type { Confirmation } from "../groups/components/form/confirm";
import { networkLabel } from "../chats/format";
import type { SourceNetwork } from "@common/contracts/source";
import { clearMessage, type MemoryCount } from "./memory-count";
import { removeFromSpaceText } from "./text";

/** The question before the chat's memories are invalidated: they are no longer used for suggestions. */
export function clearMemoriesQuestion(
  count: r<MemoryCount>,
  title: string,
  run: () => void,
): Confirmation {
  return {
    title: "Clear all memories?",
    message: clearMessage(count, title),
    actions: [{ label: "Clear", tone: "destructive", run }],
  };
}

/** The question before the chat stops being shared with its Space. */
export function removeFromSpaceQuestion(
  spaceName: string,
  run: () => void,
): Confirmation {
  return {
    title: "Remove from Space?",
    message: removeFromSpaceText(spaceName),
    actions: [{ label: "Remove", tone: "destructive", run }],
  };
}

/** The question before the person leaves a group on its source app. */
export function exitQuestion(
  title: string,
  network: SourceNetwork,
  run: () => void,
): Confirmation {
  return {
    title: `Exit ${title}?`,
    message: `You will leave this group on ${networkLabel(network)} and stop receiving its messages.`,
    actions: [{ label: "Exit", tone: "destructive", run }],
  };
}

/** The question before a group is reported to its source app. */
export function reportQuestion(
  network: SourceNetwork,
  run: () => void,
): Confirmation {
  return {
    title: "Report this group?",
    message: `The report goes to ${networkLabel(network)}. Nobody in the group is told.`,
    actions: [{ label: "Report", tone: "destructive", run }],
  };
}
