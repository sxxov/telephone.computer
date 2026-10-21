/** What stands in for the suggestions while there are none: the state in words, and a retry where it helps. */
export type SuggestionStatus = {
  text: string;
  retry?: { label: string; onPress: () => void };
};
