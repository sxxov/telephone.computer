/** The words the kit's fields draw or speak on their own controls. */
export const FIELD_WORDS = {
  /** iOS: the button beside an active search field that leaves search. */
  cancel: "Cancel",
  /** Android: the back arrow in an active search field. */
  leave: "Close search",
  /** The clear button in a search field with text. */
  clear: "Clear search",
  /** The add control of an address field, named for a screen reader and for tests that tap it. */
  addAddress: "Add address",
  /** A removable entry's button, for a screen reader: "Remove aisha@example.com". */
  remove: (label: string) => `Remove ${label}`,
  /** The phone number's country picker, and its name for a screen reader: "Country, Malaysia +60". */
  country: "Country",
  countryOf: (name: string, dial: string) => `Country, ${name} ${dial}`,
  /** The search over the countries in their picker. */
  searchCountries: "Search countries",
  /** The countries picker when nothing matches the search. */
  noCountry: "No countries match your search.",
} as const;

/** The regional indicator for "A": a region's two letters, each offset from it, spell its flag. */
const REGIONAL_A = 0x1f1e6;

/** A region's flag from its ISO 3166 code ("MY" → 🇲🇾). */
export function regionFlag(code: string): string {
  return String.fromCodePoint(
    ...[...code.toUpperCase()].map(
      (letter: string) => REGIONAL_A + letter.charCodeAt(0) - "A".charCodeAt(0),
    ),
  );
}
