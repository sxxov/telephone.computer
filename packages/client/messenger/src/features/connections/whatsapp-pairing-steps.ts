import {
  PAIRING_CODE_REQUEST_BUDGET_MS,
  PAIRING_PREPARE_BUDGET_MS,
  PAIRING_START_BUDGET_MS,
} from "../../limits";
import type { StuckStep } from "../../stuck";

/**
 * The waits of a phone-code login, each with a deadline (C131): opening the
 * connector and starting the attempt, the connector preparing the login, the
 * request for a code, and the wait for the person to type it, which ends when
 * the code's countdown reaches zero.
 */
export type PairingStep = "start" | "prepare" | "code_request" | "link";

/** How long the app waits on the native call for each step before it gives up on it; the link wait runs on the code's countdown. */
export const STEP_BUDGET_MS = {
  start: PAIRING_START_BUDGET_MS,
  prepare: PAIRING_PREPARE_BUDGET_MS,
  code_request: PAIRING_CODE_REQUEST_BUDGET_MS,
} as const;

/** What `setup.stuck` calls each step. */
export const STUCK_STEP: Readonly<Record<PairingStep, StuckStep>> = {
  start: "whatsapp_start",
  prepare: "whatsapp_prepare",
  code_request: "whatsapp_code_request",
  link: "whatsapp_link",
};

const FAILED = "WhatsApp pairing failed: ";

/** How an ended login says why: the connector's failure code after a fixed prefix. */
export function failureMessage(code: string): string {
  return `${FAILED}${code}`;
}

/** The failure code in a login's message; null for a message that is not one. */
export function failureCode(message: string): string | null {
  return /^WhatsApp pairing failed: (\w+)$/u.exec(message)?.[1] ?? null;
}

/**
 * The reason a second pairing is refused while an account, or what a
 * removed one left, is still on this phone: unlink first. The runtime answers
 * it as an error with this text (go/mobile runtime.go,
 * errWhatsAppRelinkRequiresReview), which the platform wraps, so it is found
 * inside the message.
 */
export const RELINK_CODE = "relink_requires_unlink";

const RELINK_REFUSAL = "WhatsApp account relinking requires review";

export function isRelinkRefusal(error: r<Error>): boolean {
  return error.message.includes(RELINK_REFUSAL);
}
