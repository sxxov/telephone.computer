import { countText } from "../../lib/format";
import type { GroupItem } from "./requests";

/** What the Space says when it has more members than its plan's seats: its words, and whether Upgrade is offered. */
export type SeatsBanner = { text: string; upgrade: boolean };

/** "2 members over this plan": how far over its seats a Space is, for its Settings row. */
export function overPlanText(overSeats: number): string {
  return `${countText(overSeats, "member")} over this plan`;
}

/**
 * The permanent banner of a Space over its plan's seats after a downgrade (C134), for as long as `overSeats` is
 * above 0: the owner is told how many members to remove and offered the upgrade; everyone else is told that
 * new members cannot join. Null while the Space is within its seats.
 */
export function seatsBanner(
  group: r<Pick<GroupItem, "role" | "overSeats">>,
): SeatsBanner | null {
  const over = group.overSeats ?? 0;
  if (over <= 0) return null;
  return group.role === "owner"
    ? {
        text: `${overPlanText(over)}; remove members or upgrade`,
        upgrade: true,
      }
    : {
        text: "This Space has more members than its plan allows, so new members can't join.",
        upgrade: false,
      };
}
