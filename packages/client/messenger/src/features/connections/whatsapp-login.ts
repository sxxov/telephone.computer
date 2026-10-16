import {
  WhatsAppPhoneNumber,
  type LocalConnection,
  type WhatsAppLoginStatus,
} from "@common/contracts/connector";
import { WHATSAPP_PAIRING_CODE_DISPLAY_MS } from "@common/contracts/limits";
import type {
  EndPairingCodeRequest,
  OpenWhatsAppResponse,
  PairingEndReason,
  ShowPairingCodeRequest,
} from "@common/contracts/native/pairing";

/** The connector calls the WhatsApp phone-code login needs (U17). */
export interface WhatsAppLoginRuntime {
  open(): Promise<LocalConnection>;
  start(connection: r<LocalConnection>): Promise<{ attemptId: string }>;
  next(
    connection: r<LocalConnection>,
    attemptId: string,
  ): Promise<WhatsAppLoginStatus>;
  submitPhone(
    connection: r<LocalConnection>,
    attemptId: string,
    phoneNumber: string,
  ): Promise<void>;
  cancel(connection: r<LocalConnection>, attemptId: string): Promise<void>;
}

/**
 * The platform calls that keep the code in view while the person is in
 * WhatsApp (M11): a Live Activity on iOS, a picture-in-picture window or a
 * notification on Android. Their answers are not read here, and a display
 * that fails never fails the login.
 */
export interface PairingCodeDisplay {
  show(request: r<ShowPairingCodeRequest>): Promise<unknown>;
  end(request: r<EndPairingCodeRequest>): Promise<unknown>;
  openWhatsApp(): Promise<OpenWhatsAppResponse>;
}

export type WhatsAppLoginState = {
  active: boolean;
  busy: boolean;
  phoneRequired: boolean;
  /** The number typed so far. */
  phoneNumber: string;
  pairingCode: string;
  /**
   * When the code on screen stops counting down (the display bound, not a
   * promise from WhatsApp); null without a code.
   */
  codeExpiresAt: number | null;
  /** How the last attempt ended; null while one is open or none ran. */
  outcome: PairingEndReason | null;
  message: string;
};

const idle: WhatsAppLoginState = {
  active: false,
  busy: false,
  phoneRequired: false,
  phoneNumber: "",
  pairingCode: "",
  codeExpiresAt: null,
  outcome: null,
  message: "",
};

type Attempt = { connection: LocalConnection; attemptId: string };

/** What the screen says when opening WhatsApp does not work. */
export const OPEN_MESSAGES = {
  notInstalled: "WhatsApp is not installed on this phone",
  failed: "WhatsApp could not be opened",
} as const;

/** What the screen says when a typed phone number does not go through. */
const PHONE_MESSAGES = {
  empty: "Enter your WhatsApp phone number",
  format:
    "Enter the number as + and digits only, with the country code, for example +60123456789",
  // The runtime takes a number only while its attempt waits for one; the
  // attempt may have ended, or the connector closed, since it asked.
  refused:
    "WhatsApp pairing is no longer waiting for a number. Cancel and start again",
} as const;

/** Why a number cannot be sent, before the runtime sees it; null if it can. */
function phoneProblem(number: string): string | null {
  if (number === "") return PHONE_MESSAGES.empty;
  return WhatsAppPhoneNumber.allows(number) ? null : PHONE_MESSAGES.format;
}

/**
 * One login attempt at a time, outside any screen's lifetime, so leaving the
 * Connections screen does not lose a pairing code that is on display.
 */
export class WhatsAppLogin {
  readonly #runtime: r<WhatsAppLoginRuntime>;
  readonly #onLinked: () => void;
  // Reports an error the attempt did not expect; Sentry keeps no content (C111).
  readonly #report: (error: unknown) => void;
  readonly #display: r<PairingCodeDisplay>;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #state: WhatsAppLoginState = idle;
  #attempt: Attempt | null = null;
  // The code on the platform display, kept here only to tell a re-issued code
  // from a repeated one and to end the display once. Never logged.
  #shownCode: string | null = null;
  // Display calls run one after another, so a code ended right after it was
  // shown is never shown after the end.
  #displayCalls: Promise<void> = Promise.resolve();

  constructor(
    runtime: r<WhatsAppLoginRuntime>,
    onLinked: () => void,
    report: (error: unknown) => void,
    display: r<PairingCodeDisplay>,
    now: () => number,
  ) {
    this.#runtime = runtime;
    this.#onLinked = onLinked;
    this.#report = report;
    this.#display = display;
    this.#now = now;
  }

  readonly getState = (): WhatsAppLoginState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(next: r<Partial<WhatsAppLoginState>>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  // Ends the attempt, and the code on the platform display with it.
  #end(message: string, reason: PairingEndReason): void {
    this.#attempt = null;
    this.#hideCode(reason);
    this.#set({ ...idle, outcome: reason, message });
  }

  #enqueueDisplay(call: () => Promise<unknown>): void {
    this.#displayCalls = this.#displayCalls.then(async () => {
      try {
        await call();
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.#report(error);
      }
    });
  }

  // A code the display already shows is not shown again: its countdown would restart.
  #showCode(code: string): void {
    if (this.#shownCode === code) return;
    this.#shownCode = code;
    const expiresAt = this.#now() + WHATSAPP_PAIRING_CODE_DISPLAY_MS;
    this.#set({ codeExpiresAt: expiresAt });
    this.#enqueueDisplay(() => this.#display.show({ code, expiresAt }));
  }

  #hideCode(reason: PairingEndReason): void {
    if (this.#shownCode === null) return;
    this.#shownCode = null;
    this.#enqueueDisplay(() => this.#display.end({ reason }));
  }

  // Each native step call waits for this attempt's next login step.
  async #observe(current: r<Attempt>): Promise<void> {
    let step: WhatsAppLoginStatus;
    try {
      step = await this.#runtime.next(current.connection, current.attemptId);
    } catch (error) {
      if (this.#attempt === current) {
        this.#report(error);
        this.#end("WhatsApp pairing failed", "failed");
      }
      if (!(error instanceof Error)) throw error;
      return;
    }
    if (this.#attempt !== current) return;
    switch (step.status) {
      case "starting":
        return;
      case "phone_number_required":
        this.#set({
          phoneRequired: true,
          message: "Enter your WhatsApp phone number in international format",
        });
        return;
      case "pairing_code_ready":
        // The expiry is set first, so a code is never on screen without it.
        this.#showCode(step.pairingCode);
        this.#set({
          pairingCode: step.pairingCode,
          message: "Enter this code in WhatsApp linked devices",
        });
        return this.#observe(current);
      case "linked":
        this.#end("WhatsApp account linked", "linked");
        this.#onLinked();
        return;
      case "failed":
        // The source closing the login after its time is the code expiring.
        this.#end(
          `WhatsApp pairing failed: ${step.code}`,
          step.code === "source_timeout" ? "expired" : "failed",
        );
        return;
    }
  }

  async start(): Promise<void> {
    this.#set({ busy: true, outcome: null });
    try {
      const connection = await this.#runtime.open();
      const started = await this.#runtime.start(connection);
      const current = { connection, attemptId: started.attemptId };
      this.#attempt = current;
      this.#set({ active: true, message: "Preparing WhatsApp phone pairing" });
      await this.#observe(current);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#report(error);
      this.#set({ message: "WhatsApp pairing could not start" });
    } finally {
      this.#set({ busy: false });
    }
  }

  // Sends the number; false when the runtime refused it or the attempt ended.
  async #send(current: r<Attempt>, number: string): Promise<boolean> {
    try {
      await this.#runtime.submitPhone(
        current.connection,
        current.attemptId,
        number,
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (this.#attempt !== current) return false;
      this.#report(error);
      this.#set({ message: PHONE_MESSAGES.refused });
      return false;
    }
    return this.#attempt === current;
  }

  /**
   * Keeps the number as it is typed. The login holds it, not the screen: on a
   * busy phone a tap can reach the app together with the last keystrokes,
   * before the screen has drawn them, and the tap then submits what is here.
   */
  readonly setPhoneNumber = (phoneNumber: string): void => {
    this.#set({ phoneNumber });
  };

  /** Sends the typed number to the attempt that asked for it. */
  async submitPhone(): Promise<void> {
    const current = this.#attempt;
    if (current === null) return;
    const number = this.#state.phoneNumber.trim();
    const problem = phoneProblem(number);
    if (problem !== null) {
      this.#set({ message: problem });
      return;
    }
    this.#set({ busy: true });
    try {
      if (!(await this.#send(current, number))) return;
      this.#set({
        phoneRequired: false,
        message: "Requesting WhatsApp pairing code",
      });
      await this.#observe(current);
    } finally {
      this.#set({ busy: false });
    }
  }

  async cancel(): Promise<void> {
    const current = this.#attempt;
    if (current === null) return;
    this.#end("WhatsApp pairing cancelled", "cancelled");
    try {
      await this.#runtime.cancel(current.connection, current.attemptId);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ message: "WhatsApp pairing ended" });
    }
  }

  /**
   * Opens WhatsApp itself, after the code is on the platform display, so the
   * code is in view when WhatsApp comes to the front.
   */
  async openWhatsApp(): Promise<void> {
    await this.#displayCalls;
    try {
      const { opened } = await this.#display.openWhatsApp();
      if (!opened) this.#set({ message: OPEN_MESSAGES.notInstalled });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#report(error);
      this.#set({ message: OPEN_MESSAGES.failed });
    }
  }
}
