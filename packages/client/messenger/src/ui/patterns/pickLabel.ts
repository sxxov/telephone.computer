import { shortName } from "../../lib/names";

/** A name that is a phone number: digits with the spaces, dashes, brackets and plus a number is written with. */
const NUMBER = /^[+()\d\s-]+$/u;

/** The name a person set beside their number, as a chat is titled: "+1 555-010-0006 ~Ben". */
const NOTED = /~\s*(\S+)\s*$/u;

/** How many of a number's last digits a pick is labelled by. */
const LAST_DIGITS = 4;

/**
 * What the picked strip calls a person or chat under its avatar (AD2-18): the
 * first word of its name; for a chat that is a number and the name its owner
 * set ("+1 555-010-0006 ~Ben"), that name; for a bare number, its last digits.
 * Never a fragment of a number such as "+1", which reads as "one more".
 */
export function pickLabel(name: string): string {
  const trimmedName = name.trim();
  const noted = NOTED.exec(trimmedName)?.[1];
  if (noted !== undefined) return noted;
  if (!NUMBER.test(trimmedName)) return shortName(trimmedName);
  return trimmedName.replace(/\D/gu, "").slice(-LAST_DIGITS);
}
