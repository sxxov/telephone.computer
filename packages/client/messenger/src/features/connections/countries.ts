/** A country's name and the calling code a WhatsApp number starts with. */
export type Country = {
  /** The ISO 3166 alpha-2 code: it keys the row and spells the flag (`flagOf`). */
  readonly region: string;
  readonly name: string;
  /** Digits only, without the "+": "60". */
  readonly dial: string;
};

/**
 * The calling codes the number field offers. Malaysia is first because the
 * product starts there (C14); the rest are the countries around it and the
 * places its people live and work, in alphabetical order. A number from
 * anywhere else still works: the phone's own number is the only input the
 * connector needs, and a missing country is added here, not worked around.
 */
const COUNTRIES: readonly Country[] = [
  { region: "MY", name: "Malaysia", dial: "60" },
  { region: "AU", name: "Australia", dial: "61" },
  { region: "BD", name: "Bangladesh", dial: "880" },
  { region: "BN", name: "Brunei", dial: "673" },
  { region: "KH", name: "Cambodia", dial: "855" },
  { region: "CA", name: "Canada", dial: "1" },
  { region: "CN", name: "China", dial: "86" },
  { region: "FR", name: "France", dial: "33" },
  { region: "DE", name: "Germany", dial: "49" },
  { region: "HK", name: "Hong Kong", dial: "852" },
  { region: "IN", name: "India", dial: "91" },
  { region: "ID", name: "Indonesia", dial: "62" },
  { region: "IE", name: "Ireland", dial: "353" },
  { region: "JP", name: "Japan", dial: "81" },
  { region: "NZ", name: "New Zealand", dial: "64" },
  { region: "PK", name: "Pakistan", dial: "92" },
  { region: "PH", name: "Philippines", dial: "63" },
  { region: "SA", name: "Saudi Arabia", dial: "966" },
  { region: "SG", name: "Singapore", dial: "65" },
  { region: "KR", name: "South Korea", dial: "82" },
  { region: "LK", name: "Sri Lanka", dial: "94" },
  { region: "TW", name: "Taiwan", dial: "886" },
  { region: "TH", name: "Thailand", dial: "66" },
  { region: "AE", name: "United Arab Emirates", dial: "971" },
  { region: "GB", name: "United Kingdom", dial: "44" },
  { region: "US", name: "United States", dial: "1" },
  { region: "VN", name: "Vietnam", dial: "84" },
];

/** The country a number is typed for until the person changes it. */
export const DEFAULT_COUNTRY: Country = COUNTRIES[0] ?? {
  region: "MY",
  name: "Malaysia",
  dial: "60",
};

/** "Malaysia +60": a country as a screen reader hears the field's code. */
export function optionText(country: r<Country>): string {
  return `${country.name} +${country.dial}`;
}

/** "+60": the calling code as the number field shows it. */
export function dialText(country: r<Country>): string {
  return `+${country.dial}`;
}

/** Where the regional indicator letters start: "A" is U+1F1E6. */
const REGIONAL_A = 0x1f1e6;

/**
 * The country's flag, spelt as the system draws one from its two-letter
 * region (🇲🇾 for MY): the owner asked for the flag beside the code (C137),
 * the one emoji of the app's own UI besides reactions.
 */
export function flagOf(country: r<Country>): string {
  return String.fromCodePoint(
    ...[...country.region.toUpperCase()].map(
      (letter: string) => REGIONAL_A + letter.charCodeAt(0) - 65,
    ),
  );
}

/**
 * The countries a search matches, in the list's order: the name or the region
 * starting a word with what was typed ("ma" finds Malaysia), or the calling
 * code starting with its digits ("+6" or "6" finds Malaysia, Singapore and the
 * rest). An empty search is the whole list, Malaysia first.
 */
export function searchCountries(query: string): readonly Country[] {
  const typed = query.trim().toLowerCase();
  if (typed === "") return COUNTRIES;
  const digits = typed.replace(/^\+/u, "");
  return COUNTRIES.filter(
    (country: r<Country>) =>
      country.name
        .toLowerCase()
        .split(/\s+/u)
        .some((word: string) => word.startsWith(typed)) ||
      country.name.toLowerCase().startsWith(typed) ||
      country.region.toLowerCase() === typed ||
      (/^\d+$/u.test(digits) && country.dial.startsWith(digits)),
  );
}

/**
 * A number typed or filled in whole, with its calling code: "+60 12-345 6789"
 * (what the phone's autofill offers) or "0060123456789". The longest calling
 * code in the list that the number starts with picks the country, and the rest
 * is the national part. A code two countries share (Canada and the United
 * States) keeps the selected country when it is one of them. Null for a number
 * with no `+` or `00` in front, or whose code is not in the list: that is a
 * national number, typed as it is.
 */
export function wholeNumber(
  text: string,
  selected: r<Country>,
): { country: Country; national: string } | null {
  const typed = text.trim();
  const digits = typed.replace(/\D/g, "");
  const rest = typed.startsWith("+")
    ? digits
    : typed.startsWith("00")
      ? digits.slice(2)
      : null;
  if (rest === null) return null;
  let found: Country | undefined;
  for (const country of COUNTRIES)
    if (
      rest.startsWith(country.dial) &&
      country.dial.length > (found?.dial.length ?? 0)
    )
      found = country;
  if (found === undefined) return null;
  return {
    country: selected.dial === found.dial ? selected : found,
    national: rest.slice(found.dial.length),
  };
}
