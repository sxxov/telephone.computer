/** What stands in for the suggestions while there are none: the state in words, and a retry where it helps. */
export type SuggestionStatus = {
  text: string;
  retry?: { label: string; onPress: () => void };
};

/**
 * The Insert glyph at the end of a suggestion row (OWN-5, T15): one glyph for the action, the same on both inline rows and in
 * the reply sheet, small beside the words (its ink about 0.6 em, subordinate to them) and in the secondary tone, never a
 * button of its own: the whole row is the target.
 */
export const INSERT_GLYPH = {
  name: "insert",
  size: "caption",
  tone: "secondary",
} as const;
