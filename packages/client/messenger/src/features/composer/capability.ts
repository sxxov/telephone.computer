import type { ReadSendCapabilityResponse } from "@common/contracts/native/send";
import type { AttachChoice } from "./attachment";

/**
 * What a chat takes from the app, until the runtime says: nothing. The
 * composer, Reply and the attach menu follow the runtime's read of the chat's
 * room features (M15), not a rule per network.
 */
export const NO_CAPABILITY: ReadSendCapabilityResponse = {
  canSend: false,
  canReply: false,
  attachmentKinds: [],
};

/**
 * The attach menu's entries a chat takes, in the menu's order: a photo or a
 * video (both come from the photo picker), a file, the person's place. A chat
 * that takes no messages offers none.
 */
function attachChoices(
  capability: r<ReadSendCapabilityResponse>,
): readonly AttachChoice[] {
  if (!capability.canSend) return [];
  const kinds = new Set(capability.attachmentKinds);
  const choices: AttachChoice[] = [];
  if (kinds.has("image") || kinds.has("video")) choices.push("photo");
  if (kinds.has("file")) choices.push("file");
  if (kinds.has("location")) choices.push("location");
  return choices;
}

/** What the composer takes from a chat's capability. */
export type ComposerCapability = {
  readonly sends: boolean;
  readonly canReply: boolean;
  readonly attachChoices: readonly AttachChoice[];
};

/**
 * The composer's three questions: does the chat take messages, does it take
 * replies (a chat that takes no messages takes no reply), and what does the
 * attach menu offer.
 */
export function composerCapability(
  capability: r<ReadSendCapabilityResponse>,
): ComposerCapability {
  return {
    sends: capability.canSend,
    canReply: capability.canSend && capability.canReply,
    attachChoices: attachChoices(capability),
  };
}
