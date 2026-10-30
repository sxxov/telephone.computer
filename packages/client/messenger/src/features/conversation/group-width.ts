/**
 * Whether a message's bubble has the width of an inline group (`useBubbleWidth`'s `group`): one that heads a group, and one that can take
 * a group (an incoming message where a Space answers), from its first paint. A group arrives later than the page (its targets are read after
 * it), so a bubble that was drawn narrower beside its avatar and widened when the group came re-wrapped its words in one frame; now the group
 * only adds height (C145, T13).
 */
export function hasGroupWidth(
  message: r<{ mine: boolean }>,
  grouped: boolean,
  scoped: boolean,
): boolean {
  return grouped || (scoped && !message.mine);
}
