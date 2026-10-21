import { nativeActions } from "../../../../ui/form/native-actions";
import { dialogs } from "../../../../ui/overlays/dialogs";
import type { ResubscribeOutcome } from "../../../billing/resubscribe";
import { resubscribeAndTell } from "./resubscribe";
import { shareInvite } from "./share";

// The Space pages' calls into the system's share sheet (`nativeActions`) and
// the app's dialogs, kept apart from the plain modules they wrap so those
// stay testable without React Native.

/** Opens the system share sheet with a Space's invite now. */
export function shareInviteNow(spaceName: string, token: string): void {
  shareInvite(nativeActions, spaceName, token);
}

/** Resubscribe from the Space screen: pays again and says how it ended in the app's dialog. */
export function resubscribeNow(
  billing: r<{
    resubscribe: (groupId: string) => Promise<ResubscribeOutcome>;
    resubscribeWords: (outcome: r<ResubscribeOutcome>) => string;
  }>,
  groupId: string,
): void {
  void resubscribeAndTell(billing, groupId, (title, message) => {
    void dialogs.tell({ title, message });
  });
}
