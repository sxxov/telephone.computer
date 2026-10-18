import { WhatsAppPhoneNumber } from "@common/contracts/connector";
import { DEFAULT_COUNTRY, wholeNumber, type Country } from "./countries";
import type { GuideState } from "./whatsapp-guide";
import { OPEN_MESSAGES, type WhatsAppLoginState } from "./whatsapp-login";
import { RELINK_CODE, failureCode } from "./whatsapp-pairing-steps";

// The WhatsApp link in stages (FTUE05 to FTUE05c): the number, then the code
// and the wait (C137 removed the steps page between them). This file holds
// the stage machine and what the code screen shows; the connector calls stay
// in WhatsAppLogin, which outlives the screen.

type WhatsAppStage = "number" | "code";

export type StageState = {
  stage: WhatsAppStage;
  country: Country;
  /** The digits typed after the country code. */
  national: string;
  /** A code was asked for and the attempt has not answered or ended yet. */
  requesting: boolean;
};

export type StageAction =
  | { type: "country"; country: Country }
  | { type: "typed"; text: string }
  | { type: "back" }
  | { type: "request" }
  | { type: "settled" };

export const initialStage: StageState = {
  stage: "number",
  country: DEFAULT_COUNTRY,
  national: "",
  requesting: false,
};

/** The longest national number: E.164 allows 15 digits in all. */
const NATIONAL_MAX = 15;

/** The number as WhatsApp wants it, `+` and digits; null until it is a plausible number. */
export function e164(country: r<Country>, national: string): string | null {
  // A leading 0 is the national trunk prefix, which international form drops.
  const digits = national.replace(/^0+/, "");
  const number = `+${country.dial}${digits}`;
  return WhatsAppPhoneNumber.allows(number) ? number : null;
}

/**
 * What is typed in the number field: its digits, up to the longest number. A
 * whole number with its calling code sets the country too, so the code is not
 * typed twice (autofill gives "+60 12-345 6789").
 */
function typedNumber(state: r<StageState>, text: string): StageState {
  const whole = wholeNumber(text, state.country);
  return {
    ...state,
    country: whole?.country ?? state.country,
    national: (whole?.national ?? text)
      .replace(/\D/g, "")
      .slice(0, NATIONAL_MAX),
  };
}

/** The stages' next state for one action. */
export function reduceStage(
  state: r<StageState>,
  action: r<StageAction>,
): StageState {
  switch (action.type) {
    case "country":
      return { ...state, country: action.country };
    case "typed":
      return typedNumber(state, action.text);
    case "back":
      return state.stage === "code"
        ? { ...state, stage: "number", requesting: false }
        : state;
    case "request":
      // A code is asked for a plausible number only, from the number or for a new code.
      return e164(state.country, state.national) === null
        ? state
        : { ...state, stage: "code", requesting: true };
    case "settled":
      return { ...state, requesting: false };
  }
}

/** What each failure the connector reports says to the person. */
const FAILURES: Record<string, string> = {
  invalid_phone_number:
    "WhatsApp did not accept this number. Go back, check it and try again.",
  rate_limited: "WhatsApp says there were too many attempts. Try again later.",
  source_login_failed: "WhatsApp could not link this number. Try again.",
  unsupported_auth_step: "WhatsApp asked for a step this app cannot do yet.",
  source_disconnected: "The connection dropped. Try again.",
  // A step before the code got no answer within its deadline (C131).
  source_no_answer:
    "WhatsApp did not answer in time. Check your connection and try again.",
  // The runtime will not pair over an account, or what one left, still on this phone.
  [RELINK_CODE]: "Unlink WhatsApp first, then link it again.",
};

/** The login's failure message, in words; a message that is not a connector failure is kept. */
function failureText(message: string): string {
  const code = failureCode(message);
  return (code === null ? undefined : FAILURES[code]) ?? message;
}

/** What the code screen shows. */
export type CodeView =
  | {
      kind: "requesting";
      /** The guide window, which is up before the code is (DR-04). */
      guide: GuideState;
    }
  | {
      kind: "waiting";
      code: string;
      remainingMs: number;
      /** The guide window the page points to, when there is one. */
      guide: GuideState;
      /** Why "Open WhatsApp" did not work, when it did not. */
      note: string | null;
      /** Where the platform shows the code outside the app; null until it answers (NU-14). */
      presentation: WhatsAppLoginState["presentation"];
    }
  | { kind: "expired" }
  | {
      kind: "failed";
      message: string;
      /**
       * Why, when the connector or a deadline said so (`source_no_answer`,
       * `relink_requires_unlink`, `rate_limited`, …); null for a failure with
       * no code, such as an attempt that could not start.
       */
      code: string | null;
    }
  | { kind: "linked" };

/**
 * The code screen's view of the login at `now`. How the attempt ended wins;
 * then a code on screen (expired once its countdown is over, which may be
 * before the source gives up); then a request still under way. Anything else
 * means the attempt could not start or was refused, and says why.
 */
export function codeView(
  login: r<WhatsAppLoginState>,
  requesting: boolean,
  now: number,
): CodeView {
  switch (login.outcome) {
    case "linked":
      return { kind: "linked" };
    case "expired":
      return { kind: "expired" };
    case "failed":
      return {
        kind: "failed",
        message: failureText(login.message),
        code: failureCode(login.message),
      };
    case "cancelled":
    case null:
      break;
  }
  if (login.pairingCode !== "" && login.codeExpiresAt !== null) {
    const remainingMs = login.codeExpiresAt - now;
    const note = Object.values<string>(OPEN_MESSAGES).includes(login.message)
      ? login.message
      : null;
    return remainingMs <= 0
      ? { kind: "expired" }
      : {
          kind: "waiting",
          code: login.pairingCode,
          remainingMs,
          note,
          guide: login.guide,
          presentation: login.presentation,
        };
  }
  if (requesting || login.busy)
    return { kind: "requesting", guide: login.guide };
  return {
    kind: "failed",
    message:
      login.message === ""
        ? "WhatsApp pairing could not start"
        : failureText(login.message),
    code: failureCode(login.message),
  };
}

/**
 * Whether the page points to the guide window instead of listing the steps
 * itself: the window is up while a code is asked for or waited for. Without
 * it (iOS, Android without picture-in-picture, or a window the person
 * closed) the page carries the steps.
 */
export function pointsToWindow(view: r<CodeView>): boolean {
  return (
    (view.kind === "requesting" || view.kind === "waiting") && view.guide.open
  );
}

/** "Expires in 2:41"; the clock never reads below 0:00. */
export function countdownText(remainingMs: number): string {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const rest = String(seconds % 60).padStart(2, "0");
  return `Expires in ${String(Math.floor(seconds / 60))}:${rest}`;
}

/** The part of the login that asking for a code uses. */
export interface CodeRequester {
  getState(): WhatsAppLoginState;
  setPhoneNumber(phoneNumber: string): void;
  start(): Promise<void>;
  submitPhone(): Promise<void>;
}

/**
 * Asks WhatsApp for a code for this number: opens an attempt unless one
 * already waits for a number, then sends the number. The attempt starts only
 * now, not when the number was typed, so the time spent reading the steps in
 * WhatsApp is not spent waiting inside a login that may time out. Resolves
 * when the attempt ends, so a screen that wants the code watches the login.
 */
export async function requestWhatsAppCode(
  login: r<CodeRequester>,
  phone: string,
): Promise<void> {
  login.setPhoneNumber(phone);
  if (!login.getState().active) await login.start();
  if (login.getState().phoneRequired) await login.submitPhone();
}
