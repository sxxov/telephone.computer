/** A bubble is at most this share of its row. */
const SHARE = 0.78;

/**
 * A bubble's width in points, for a bubble drawn inside a native view (the iOS
 * context menu's host), which sizes to its content and so has no parent width
 * to take 78% of. It is the room the row leaves the bubble, the window less the
 * list's side padding twice and the avatar column of an incoming bubble in a
 * group, times 78%, whole points.
 */
export function bubbleBudget(input: {
  readonly windowWidth: number;
  /** The list's padding on each side. */
  readonly sidePadding: number;
  /** The room the sender's avatar takes beside an incoming bubble in a group; 0 elsewhere. */
  readonly avatarColumn: number;
}): number {
  const room = input.windowWidth - 2 * input.sidePadding - input.avatarColumn;
  return Math.floor(Math.max(0, room) * SHARE);
}
