import { useMemo } from "react";
import { usePaidAccount, useSelection } from "../groups/api";
import { accountText } from "../groups/text";
import {
  paidMembership,
  visibleRows,
  type GroupView,
  type Membership,
} from "../groups/view";
import type { ChatListRow } from "./merge";

const EVERY: Membership = { kind: "every" };

/**
 * The chats of the chosen view, and which chats it holds: every chat on this
 * phone (All), or those assigned to one paid group (a Space), known once the
 * group's selection is read.
 */
export function useVisibleChats(
  view: r<GroupView>,
  rows: readonly r<ChatListRow>[],
): { rows: readonly r<ChatListRow>[]; membership: Membership } {
  const paid = usePaidAccount();
  const paidView = view.kind === "paid" ? view : null;
  const selection = useSelection(
    paidView !== null && paid.kind === "ready" ? paid.account : null,
    paidView?.groupId ?? null,
  );
  const membership = useMemo((): Membership => {
    if (paidView === null) return EVERY;
    if (paid.kind !== "ready")
      return { kind: "unavailable", reason: accountText(paid.kind) };
    return paidMembership(selection.read, selection.failed);
  }, [paidView?.groupId, paid.kind, selection.read, selection.failed]);
  const visible = useMemo(
    () => visibleRows(rows, membership),
    [rows, membership],
  );
  return { rows: visible, membership };
}
