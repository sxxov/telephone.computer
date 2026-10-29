/** What a row knew of its message's inline group when it was drawn for that message. */
export type GroupMemory = { readonly id: string; readonly had: boolean };

/**
 * Whether a message's inline group arrived after its row was drawn (C146, T13): the phone's known targets put every known group in the
 * first frame, and one that arrives later (a new target, a read that answered after the page) is growth at the list's end that the
 * glide takes, as a send's is: the list rises to its new end on one spring, not in one jump. `memory` is what the row knew when it was first drawn for this message (null for a row not yet drawn);
 * a row the list reuses for another message starts again.
 */
export function lateGroup(
  memory: GroupMemory | null,
  id: string,
  grouped: boolean,
): { memory: GroupMemory; late: boolean } {
  const known =
    memory !== null && memory.id === id ? memory : { id, had: grouped };
  return { memory: known, late: grouped && !known.had };
}
