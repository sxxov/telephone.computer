/**
 * One row of a list of messages, files or links (the gallery's Links and Docs,
 * the starred messages): the words the row shows and the words a screen
 * reader says, which are the same words with the commas a sentence has.
 */
export type TextRow = {
  /** The message and part it is, so the list keeps its rows when it grows. */
  readonly key: string;
  readonly title: string;
  readonly subtitle: string | undefined;
  readonly label: string;
  /** The address the row opens; undefined for a row that is information. */
  readonly link: string | undefined;
};

/** The parts of a text that are there, joined: "2 KB · Today". */
export function joined(parts: readonly (string | undefined)[], by: string) {
  return parts.filter((part) => part !== undefined && part !== "").join(by);
}
