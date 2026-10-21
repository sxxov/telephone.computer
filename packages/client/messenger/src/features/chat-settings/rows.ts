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

/** A text row's `FormRow` content, and the key that keeps it. */
type TextRowContent = {
  key: string;
  title: string;
  subtitle?: string;
  accessibilityLabel: string;
  onPress?: () => void;
};

/**
 * A text row as a paged section draws it: a row with an address opens it,
 * any other row is information.
 */
export function textRowContent(
  row: r<TextRow>,
  open: (url: string) => void,
): TextRowContent {
  const link = row.link;
  return {
    key: row.key,
    title: row.title,
    accessibilityLabel: row.label,
    ...(row.subtitle === undefined ? {} : { subtitle: row.subtitle }),
    ...(link === undefined ? {} : { onPress: () => open(link) }),
  };
}
