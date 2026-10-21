import { CHAT_APP_UNREACHABLE, chatTitle } from "../../lib";
import type { ChatListRow } from "../chats/merge";
import type { ForwardPlan, ForwardSend } from "./forward";

/** The dialogs the pick asks with: the kit's `dialogs.confirm` and `dialogs.tell`, which take more options than these. */
type Confirm = (
  options: r<{ title: string; confirmLabel: string }>,
) => Promise<boolean>;
type Tell = (
  options: r<{ title: string; message: string }>,
) => Promise<undefined>;

/** What picking a chat to forward to does, handed in by the screen: the dialogs, the send and the navigation. */
export type ForwardPick = {
  confirm: Confirm;
  tell: Tell;
  send: (
    row: r<ChatListRow>,
    send: r<ForwardSend>,
  ) => Promise<"sent" | "unavailable" | "refused">;
  /** Opens the chat the message went to. */
  open: (row: r<ChatListRow>) => void;
};

/** How a pick ended: nothing was ready, the person said no, the message went, or it could not. */
type PickResult = "waiting" | "cancelled" | "sent" | "failed";

/** What the dialog says when the chat cannot take the message. */
function failure(outcome: "unavailable" | "refused"): string {
  return outcome === "unavailable"
    ? CHAT_APP_UNREACHABLE
    : "This chat can't take that message.";
}

/**
 * The person picked a chat: once the message can go, ask "Forward to Family?",
 * send it as their own on a yes and open the chat; if the chat or its app
 * cannot take it, say so and stay, so the person can pick again.
 */
export async function forwardTo(
  pick: r<ForwardPick>,
  row: r<ChatListRow>,
  plan: r<ForwardPlan>,
): Promise<PickResult> {
  if (plan.kind !== "ready") return "waiting";
  const yes = await pick.confirm({
    title: `Forward to ${chatTitle(row.summary)}?`,
    confirmLabel: "Forward",
  });
  if (!yes) return "cancelled";
  const outcome = await pick.send(row, plan.send);
  if (outcome === "sent") {
    pick.open(row);
    return "sent";
  }
  await pick.tell({ title: "Couldn't forward", message: failure(outcome) });
  return "failed";
}
