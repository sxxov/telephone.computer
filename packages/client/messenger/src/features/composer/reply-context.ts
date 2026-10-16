/** The reply being written: whom it answers and a line of what they said; both null for a message older than the loaded pages. */
export type ReplyContext = { name: string | null; text: string | null };
