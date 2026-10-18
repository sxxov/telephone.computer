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
  PairingGuideChange,
  ShowPairingCodeRequest,
  ShowPairingCodeResponse,
} from "@common/contracts/native/pairing";
import type { StuckReport } from "../../stuck";
import { Watchdog, type Timers } from "../../timers";
import { closedGuide, type GuideState } from "./whatsapp-guide";
import { GuideLink } from "./whatsapp-guide-link";
import {
  RELINK_CODE,
  STEP_BUDGET_MS,
  STUCK_STEP,
  failureMessage,
  isRelinkRefusal,
  type PairingStep,
} from "./whatsapp-pairing-steps";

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
 * The platform calls that keep the guide and the code in view while the
 * person is in WhatsApp (M11, DR-04): a Live Activity on iOS, a
 * picture-in-picture slideshow or a notification on Android. `start` opens the
 * guide when the pairing page opens, before a code exists; `show` supplies the
 * code. Both answer where the code can be seen, which the screen says
 * (NU-14), so it never promises a window the phone will not draw. `watch`
 * hears the window move itself (Back and Next). A display that fails never
 * fails the login.
 */
export interface PairingCodeDisplay {
  start(): Promise<ShowPairingCodeResponse>;
  watch(listener: r<(change: r<PairingGuideChange>) => void>): {
    remove(): void;
  };
  show(request: r<ShowPairingCodeRequest>): Promise<ShowPairingCodeResponse>;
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
  /**
   * Where the code can be seen outside the app, as the platform answered when
   * it showed the code; `none` when it could not be shown (or the call
   * failed). Null until the platform answers, and without a code.
   */
  presentation: ShowPairingCodeResponse["presentation"] | null;
  /** The guide window's slideshow, while the pairing page is open (DR-04). */
  guide: GuideState;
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
  presentation: null,
  guide: closedGuide,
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
 * One login attempt at a time. The object outlives any render of the link
 * screen, so what the screen shows is read from it; the screen's hook ends an
 * attempt still waiting for its code when the screen is left (the code must
 * not stay in the Live Activity or the window), and going to WhatsApp does
 * not leave the screen. Every wait has a deadline (C131): a step the native
 * side does not answer in time, or a code whose countdown ran out, ends the
 * attempt with a reason, and a stale answer is ignored.
 */
export class WhatsAppLogin {
  readonly #runtime: r<WhatsAppLoginRuntime>;
  readonly #onLinked: () => void;
  // Reports an error the attempt did not expect; Sentry keeps no content (C111).
  readonly #report: (error: unknown) => void;
  readonly #display: r<PairingCodeDisplay>;
  readonly #timers: r<Timers>;
  // Tells `setup.stuck` that a wait went past its deadline: content-free.
  readonly #stuck: (report: r<StuckReport>) => void;
  readonly #watchdog: Watchdog;
  readonly #listeners = new Set<() => void>();
  // Counts starts and give-ups: an answer that belongs to an earlier count is ignored.
  #run = 0;
  #stepStartedAt = 0;
  #state: WhatsAppLoginState = idle;
  #attempt: Attempt | null = null;
  // The code on the platform display, kept here only to tell a re-issued code
  // from a repeated one and to end the display once. Never logged.
  #shownCode: string | null = null;
  // The guide window on the platform display, for the attempt under way.
  readonly #guide: GuideLink;
  // Display calls run one after another, so a code ended right after it was
  // shown is never shown after the end.
  #displayCalls: Promise<void> = Promise.resolve();

  constructor(
    runtime: r<WhatsAppLoginRuntime>,
    onLinked: () => void,
    report: (error: unknown) => void,
    display: r<PairingCodeDisplay>,
    timers: r<Timers>,
    stuck: (report: r<StuckReport>) => void,
  ) {
    this.#runtime = runtime;
    this.#onLinked = onLinked;
    this.#report = report;
    this.#display = display;
    this.#guide = new GuideLink(display, (guide) => this.#set({ guide }));
    this.#timers = timers;
    this.#stuck = stuck;
    this.#watchdog = new Watchdog(timers);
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
    this.#watchdog.disarm();
    this.#attempt = null;
    this.#hideDisplay(reason);
    this.#set({ ...idle, outcome: reason, message });
  }

  // Starts a wait's clock: past `ms` the attempt gives up on `step`.
  #watch(step: PairingStep, ms: number): void {
    const run = this.#run;
    this.#stepStartedAt = this.#timers.now();
    this.#watchdog.arm(ms, () => {
      if (this.#run === run) this.#giveUp(step);
    });
  }

  // A wait went past its deadline. The attempt ends with the reason the screen
  // says, the native side is told to stop, and any answer still on its way is
  // ignored. A code that ran out is the countdown at zero, and ends as expired.
  #giveUp(step: PairingStep): void {
    const current = this.#attempt;
    const expired = step === "link";
    this.#run += 1;
    this.#stuck({
      step: STUCK_STEP[step],
      code: expired ? "code_expired" : "no_answer",
      durationMs: this.#timers.now() - this.#stepStartedAt,
    });
    this.#end(
      failureMessage(expired ? "source_timeout" : "source_no_answer"),
      expired ? "expired" : "failed",
    );
    if (current !== null) void this.#cancelNative(current);
  }

  // The connector said a wait ran out its own budget: the same stuck state, reported from its side.
  #reportLateStep(step: PairingStep, code: string): void {
    if (code !== "source_no_answer" && code !== "source_timeout") return;
    this.#stuck({
      step: STUCK_STEP[step],
      code: step === "link" ? "code_expired" : "no_answer",
      durationMs: this.#timers.now() - this.#stepStartedAt,
    });
  }

  async #cancelNative(current: r<Attempt>): Promise<void> {
    try {
      await this.#runtime.cancel(current.connection, current.attemptId);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#report(error);
    }
  }

  // `failed` runs when the call fails, before the error is reported.
  #enqueueDisplay(call: () => Promise<unknown>, failed = () => {}): void {
    this.#displayCalls = this.#displayCalls.then(async () => {
      try {
        await call();
      } catch (error) {
        failed();
        if (!(error instanceof Error)) throw error;
        this.#report(error);
      }
    });
  }

  // Records where the platform put `code`. An answer for a code that has
  // since been replaced or ended is ignored.
  #present(
    code: string,
    presentation: ShowPairingCodeResponse["presentation"],
  ): void {
    if (this.#shownCode === code) this.#set({ presentation });
  }

  // A code the display already shows is not shown again: its countdown would restart.
  #showCode(code: string): void {
    if (this.#shownCode === code) return;
    this.#shownCode = code;
    const expiresAt = this.#timers.now() + WHATSAPP_PAIRING_CODE_DISPLAY_MS;
    this.#set({ codeExpiresAt: expiresAt });
    // The countdown reaching zero ends the attempt: that code is no longer good to type.
    this.#watch("link", WHATSAPP_PAIRING_CODE_DISPLAY_MS);
    this.#enqueueDisplay(
      async () => {
        const shown = await this.#display.show({ code, expiresAt });
        this.#present(code, shown.presentation);
      },
      // A display that failed shows nothing outside the app, and the screen says so.
      () => this.#present(code, "none"),
    );
  }

  // Opens the guide as the attempt begins, so the window floats over the
  // pairing page at once and the steps run while the code is still asked for.
  #openGuide(run: number): void {
    this.#guide.open();
    this.#enqueueDisplay(async () => {
      const started = await this.#guide.start();
      // An answer for an attempt that has ended or been replaced is ignored.
      if (started !== null && this.#run === run)
        this.#set({ presentation: started.presentation });
    });
  }

  // Ends the guide and the code on the platform display, once each.
  #hideDisplay(reason: PairingEndReason): void {
    const guided = this.#guide.active;
    this.#guide.close();
    if (!guided && this.#shownCode === null) return;
    this.#shownCode = null;
    this.#enqueueDisplay(() => this.#display.end({ reason }));
  }

  // Each native step call waits for this attempt's next login step, in the
  // wait `step` names (the caller has started its clock).
  async #observe(current: r<Attempt>, waiting: PairingStep): Promise<void> {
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
        // The attempt waits for the app, not for the connector.
        this.#watchdog.disarm();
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
        return this.#observe(current, "link");
      case "linked":
        this.#end("WhatsApp account linked", "linked");
        this.#onLinked();
        return;
      case "failed":
        this.#reportLateStep(waiting, step.code);
        // The source closing the login after its time is the code expiring.
        this.#end(
          failureMessage(step.code),
          step.code === "source_timeout" ? "expired" : "failed",
        );
        return;
    }
  }

  async start(): Promise<void> {
    this.#run += 1;
    const run = this.#run;
    this.#set({ busy: true, outcome: null });
    this.#openGuide(run);
    this.#watch("start", STEP_BUDGET_MS.start);
    try {
      const connection = await this.#runtime.open();
      const started = await this.#runtime.start(connection);
      if (this.#run !== run) {
        // The wait for these two calls ended first, so nobody wants this attempt.
        void this.#cancelNative({ connection, attemptId: started.attemptId });
        return;
      }
      const current = { connection, attemptId: started.attemptId };
      this.#attempt = current;
      this.#set({ active: true, message: "Preparing WhatsApp phone pairing" });
      this.#watch("prepare", STEP_BUDGET_MS.prepare);
      await this.#observe(current, "prepare");
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (this.#run !== run) {
        this.#report(error);
        return;
      }
      if (isRelinkRefusal(error)) {
        // Expected, and fixed by unlinking: not an error to report.
        this.#end(failureMessage(RELINK_CODE), "failed");
        return;
      }
      this.#report(error);
      // Nothing started, so the guide has nothing to guide to.
      if (this.#run === run) this.#hideDisplay("failed");
      this.#set({
        guide: closedGuide,
        message: "WhatsApp pairing could not start",
      });
    } finally {
      if (this.#run === run) {
        this.#watchdog.disarm();
        this.#set({ busy: false });
      }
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
    this.#watch("code_request", STEP_BUDGET_MS.code_request);
    try {
      if (!(await this.#send(current, number))) {
        // Refused, or the attempt ended: nothing is being asked of the connector.
        if (this.#attempt === current) this.#watchdog.disarm();
        return;
      }
      this.#set({
        phoneRequired: false,
        message: "Requesting WhatsApp pairing code",
      });
      await this.#observe(current, "code_request");
    } finally {
      this.#set({ busy: false });
    }
  }

  async cancel(): Promise<void> {
    const current = this.#attempt;
    if (current === null) {
      // The page was left before the attempt opened: the guide goes too, and
      // the start still under way gives up when it answers.
      if (this.#guide.active) {
        this.#run += 1;
        this.#watchdog.disarm();
        this.#hideDisplay("cancelled");
        this.#set({
          ...idle,
          outcome: "cancelled",
          message: "WhatsApp pairing cancelled",
        });
      }
      return;
    }
    this.#end("WhatsApp pairing cancelled", "cancelled");
    try {
      await this.#runtime.cancel(current.connection, current.attemptId);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ message: "WhatsApp pairing ended" });
    }
  }

  /**
   * Opens WhatsApp itself, after the guide and the code are on the platform
   * display, so they are in view when WhatsApp comes to the front. The guide
   * moves on from its first step once WhatsApp has opened.
   */
  async openWhatsApp(): Promise<void> {
    await this.#displayCalls;
    try {
      const { opened } = await this.#display.openWhatsApp();
      if (opened) this.#guide.opened();
      else this.#set({ message: OPEN_MESSAGES.notInstalled });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#report(error);
      this.#set({ message: OPEN_MESSAGES.failed });
    }
  }
}
