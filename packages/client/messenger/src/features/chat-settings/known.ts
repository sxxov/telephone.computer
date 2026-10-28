/** What each of the page's sections waits on, as far as it is read. */
export type SettingsReads = {
  /** The gallery's shelf sizes (Media, links and docs). */
  media: boolean;
  /** The starred messages' count. */
  starred: boolean;
  /** What the chat's source lets the person do (Privacy, the source's settings, Exit). */
  features: boolean;
  /** The Space the chat is in, or that it is in none. */
  space: boolean;
  /** A group's member count; a direct chat has none to wait for. */
  members: boolean;
  /** How many memories the chat has (the Memories row's value, and whether Privacy offers to clear them); a phone with no account has none to wait for. */
  memories: boolean;
};

/** Whether everything that decides which sections the page has, and how tall each is, is read. */
export function settingsKnown(reads: r<SettingsReads>): boolean {
  return (
    reads.media &&
    reads.starred &&
    reads.features &&
    reads.space &&
    reads.members &&
    reads.memories
  );
}
