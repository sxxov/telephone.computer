import { WhatsAppPhoneNumber } from "@common/contracts/connector";
import { STORE_PLAN_IDS, type StorePlanId } from "@common/contracts/plans";
import { type } from "arktype";
import {
  STAGING_BYPASS_DEFAULT_PLAN,
  STAGING_BYPASS_PHONES_MAX,
} from "../limits";

/** The staging bypass's allowlist: each listed number (E.164) with the plan its testers get. */
export type BypassPhones = ReadonlyMap<string, StorePlanId>;

/**
 * Reads the setting `STAGING_PLAN_BYPASS_PHONES`: numbers separated by commas, each `+<E.164>` or `+<E.164>=<plan>`
 * (`personal`, `team` or `company`; `company` when none is named). Null when any entry is malformed, names a number
 * twice (which plan would it be?) or the list is longer than the limit: a wrong list must stop the API, not
 * silently leave a tester out or in.
 */
export function parseBypassPhones(text: string): BypassPhones | null {
  const entries = text.split(",").map((entry) => entry.trim());
  if (entries.length > STAGING_BYPASS_PHONES_MAX) return null;
  const phones = new Map<string, StorePlanId>();
  for (const entry of entries) {
    const [phone = "", plan = STAGING_BYPASS_DEFAULT_PLAN, ...rest] =
      entry.split("=");
    const named = STORE_PLAN_IDS.find((id) => id === plan);
    if (
      rest.length > 0 ||
      named === undefined ||
      WhatsAppPhoneNumber(phone) instanceof type.errors ||
      phones.has(phone)
    )
      return null;
    phones.set(phone, named);
  }
  return phones;
}
