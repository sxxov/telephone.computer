import type {
  LocalConnection,
  WhatsAppLoginStatus,
} from "@common/contracts/connector";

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

export type WhatsAppLoginState = {
  active: boolean;
  busy: boolean;
  phoneRequired: boolean;
  pairingCode: string;
  message: string;
};

const idle: WhatsAppLoginState = {
  active: false,
  busy: false,
  phoneRequired: false,
  pairingCode: "",
  message: "",
};

type Attempt = { connection: LocalConnection; attemptId: string };

/**
 * One login attempt at a time, outside any screen's lifetime, so leaving the
 * Connections screen does not lose a pairing code that is on display.
 */
export class WhatsAppLogin {
  readonly #runtime: r<WhatsAppLoginRuntime>;
  readonly #onLinked: () => void;
  readonly #listeners = new Set<() => void>();
  #state: WhatsAppLoginState = idle;
  #attempt: Attempt | null = null;

  constructor(runtime: r<WhatsAppLoginRuntime>, onLinked: () => void) {
    this.#runtime = runtime;
    this.#onLinked = onLinked;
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

  #end(message: string): void {
    this.#attempt = null;
    this.#set({ ...idle, message });
  }

  // Each native step call waits for this attempt's next login step.
  async #observe(current: r<Attempt>): Promise<void> {
    let step: WhatsAppLoginStatus;
    try {
      step = await this.#runtime.next(current.connection, current.attemptId);
    } catch (error) {
      if (this.#attempt === current) this.#end("WhatsApp pairing failed");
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
        this.#set({
          pairingCode: step.pairingCode,
          message: "Enter this code in WhatsApp linked devices",
        });
        return this.#observe(current);
      case "linked":
        this.#end("WhatsApp account linked");
        this.#onLinked();
        return;
      case "failed":
        this.#end(`WhatsApp pairing failed: ${step.code}`);
        return;
    }
  }

  async start(): Promise<void> {
    this.#set({ busy: true });
    try {
      const connection = await this.#runtime.open();
      const started = await this.#runtime.start(connection);
      const current = { connection, attemptId: started.attemptId };
      this.#attempt = current;
      this.#set({ active: true, message: "Preparing WhatsApp phone pairing" });
      await this.#observe(current);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ message: "WhatsApp pairing could not start" });
    } finally {
      this.#set({ busy: false });
    }
  }

  async submitPhone(phoneNumber: string): Promise<void> {
    const current = this.#attempt;
    if (current === null) return;
    this.#set({ busy: true });
    try {
      await this.#runtime.submitPhone(
        current.connection,
        current.attemptId,
        phoneNumber.trim(),
      );
      this.#set({
        phoneRequired: false,
        message: "Requesting WhatsApp pairing code",
      });
      await this.#observe(current);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ message: "Enter a valid international phone number" });
    } finally {
      this.#set({ busy: false });
    }
  }

  async cancel(): Promise<void> {
    const current = this.#attempt;
    if (current === null) return;
    this.#end("WhatsApp pairing cancelled");
    try {
      await this.#runtime.cancel(current.connection, current.attemptId);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ message: "WhatsApp pairing ended" });
    }
  }
}
