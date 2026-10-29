import type { ReadAccountProfileResponse } from "@common/contracts/native/account";
import type { LinkedLocalAccount } from "../../connectors/runtime";

/** What the staging plan bypass asks of the server (C150); the app passes the real call, tests a fake. */
export type PlanBypassApi = {
  /** Whether the staging API grants this number (E.164) a Space with no purchase. */
  planBypass: (phone: string, signal?: AbortSignal) => Promise<boolean>;
};

/**
 * Whether the number is on the staging allowlist, so a Space can be created with no purchase. Nothing is asked
 * without a number: a build that is not a staging build, or one with no WhatsApp linked, never reaches the server.
 */
export async function bypassGrants(
  api: r<PlanBypassApi>,
  phone: string | null,
  signal?: AbortSignal,
): Promise<boolean> {
  return phone !== null && (await api.planBypass(phone, signal));
}

/** A number as WhatsApp's profile shows it ("+65 9123 4567") in E.164 ("+6591234567"), or null when it is not one. */
function e164Of(text: string): string | null {
  const digits = text.replace(/[\s().-]/g, "").replace(/^\+/, "");
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}

/**
 * The number of the first linked WhatsApp account whose profile has one (C150), or null. `profiles` are in the
 * accounts' order, undefined until read.
 */
export function linkedWhatsAppPhone(
  accounts: readonly r<LinkedLocalAccount>[],
  profiles: readonly (r<ReadAccountProfileResponse> | undefined)[],
): string | null {
  for (const [index, account] of accounts.entries()) {
    const phone = profiles[index]?.phone;
    if (account.connection.network !== "whatsapp" || !phone) continue;
    const number = e164Of(phone);
    if (number !== null) return number;
  }
  return null;
}
