/** The words the kit's fields draw or speak on their own controls. */
export const FIELD_WORDS = {
  /** iOS: the button beside an active search field that leaves search. */
  cancel: "Cancel",
  /** Android: the back arrow in an active search field. */
  leave: "Close search",
  /** The clear button in a search field with text. */
  clear: "Clear search",
  /** A removable entry's button, for a screen reader: "Remove aisha@example.com". */
  remove: (label: string) => `Remove ${label}`,
  /** The phone number's country row, and the picker it opens. */
  country: "Country",
  /** The search over the countries in their picker. */
  searchCountries: "Search countries",
  /** The countries picker when nothing matches the search. */
  noCountry: "No countries match your search.",
} as const;
