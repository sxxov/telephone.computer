/**
 * How a message's bubble is sized beside its inline group, decided once, from what the phone knew when the row was first drawn (`hadGroup`:
 * the message was a replyable target then, from the last-known targets or the page's own read) and never again, so a group that arrives
 * later changes the bubble's height and nothing else (N4):
 * - `wide`: the bubble takes the group's width and its words wrap to all of it, as WhatsApp's link-preview bubble does;
 * - `fit`: a group that is late (it is there now, it was not at first paint) hugs the bubble it came to, whatever width that is, and
 *   its slots take that width: the bubble is not widened to the group's.
 * Every other bubble hugs its words up to the row's share.
 */
export function groupLayout(
  hadGroup: boolean,
  grouped: boolean,
): { wide: boolean; fit: boolean } {
  return { wide: hadGroup, fit: grouped && !hadGroup };
}
