/** A country's name and the calling code a WhatsApp number starts with. */
export type Country = {
  /** The ISO 3166 alpha-2 code: it keys the row and names no flag (no emoji in the UI). */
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
export const COUNTRIES: readonly Country[] = [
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

/** "Malaysia +60": a country as the pickers' options and field say it. */
export function optionText(country: r<Country>): string {
  return `${country.name} +${country.dial}`;
}
