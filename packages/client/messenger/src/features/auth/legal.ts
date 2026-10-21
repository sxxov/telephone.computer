/** The two pages the welcome's terms line links to. */
export type LegalPage = "terms" | "privacy";

/** What a legal page says until it is published: its name, and when it will be there. */
export const LEGAL_NOT_YET: Readonly<
  Record<LegalPage, { title: string; message: string }>
> = {
  terms: {
    title: "Terms of Service",
    message: "The Terms of Service will be available at launch.",
  },
  privacy: {
    title: "Privacy Policy",
    message: "The Privacy Policy will be available at launch.",
  },
};
