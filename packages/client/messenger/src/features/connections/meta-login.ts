import {
  MetaLoginSubmission,
  type LocalConnection,
  type MetaLoginStatus,
} from "@common/contracts/connector";

export type MetaNetwork = "instagram" | "facebook_messenger";

/**
 * The connector calls an Instagram or Messenger sign-in needs, on the
 * generated bridge.
 */
export interface MetaLoginRuntime {
  open(network: MetaNetwork): Promise<LocalConnection>;
  start(connection: r<LocalConnection>): Promise<MetaLoginStatus>;
  read(
    connection: r<LocalConnection>,
    attemptId: string,
  ): Promise<MetaLoginStatus>;
  submit(
    connection: r<LocalConnection>,
    submission: r<MetaLoginSubmission>,
  ): Promise<void>;
  cancel(
    connection: r<LocalConnection>,
    attemptId: string,
  ): Promise<MetaLoginStatus>;
  /**
   * Resolves at the attempt's next step change event (onMetaLoginStep).
   * Called before the read it follows, so no change is missed between them.
   */
  stepChanged(connection: r<LocalConnection>, attemptId: string): Promise<void>;
}

export type MetaLoginState = {
  network: MetaNetwork | null;
  status: r<MetaLoginStatus> | null;
  busy: boolean;
  error: string;
};

const idle: MetaLoginState = {
  network: null,
  status: null,
  busy: false,
  error: "",
};

type Attempt = { connection: LocalConnection; attemptId: string };

/** The source is still moving this step on; the user has nothing to do. */
function changing(status: r<MetaLoginStatus> | null): boolean {
  return (
    status?.status === "starting" ||
    status?.status === "waiting_for_approval" ||
    status?.status === "cancelling"
  );
}

/** The attempt ended: linked, cancelled or failed. */
export function settled(status: r<MetaLoginStatus> | null): boolean {
  return (
    status?.status === "linked" ||
    status?.status === "cancelled" ||
    status?.status === "failed"
  );
}

/**
 * One Instagram or Messenger sign-in at a time, outside any screen's
 * lifetime, so leaving the screen does not lose a step in progress.
 */
export class MetaLogin {
  readonly #runtime: r<MetaLoginRuntime>;
  readonly #onLinked: () => void;
  readonly #listeners = new Set<() => void>();
  #state: MetaLoginState = idle;
  #attempt: r<Attempt> | null = null;
  #following: r<Attempt> | null = null;

  constructor(runtime: r<MetaLoginRuntime>, onLinked: () => void) {
    this.#runtime = runtime;
    this.#onLinked = onLinked;
  }

  readonly getState = (): MetaLoginState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(next: r<Partial<MetaLoginState>>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  #show(attempt: r<Attempt>, status: r<MetaLoginStatus>): void {
    if (this.#attempt !== attempt) return;
    this.#set({ status });
    if (status.status === "linked") this.#onLinked();
    if (changing(status)) void this.#follow(attempt);
  }

  // Reads the step again at each step change while the source is still
  // changing it; the wait is armed before each read.
  async #follow(attempt: r<Attempt>): Promise<void> {
    if (this.#following === attempt) return;
    this.#following = attempt;
    try {
      while (this.#attempt === attempt && changing(this.#state.status)) {
        const changed = this.#runtime.stepChanged(
          attempt.connection,
          attempt.attemptId,
        );
        const status = await this.#runtime.read(
          attempt.connection,
          attempt.attemptId,
        );
        if (this.#attempt !== attempt) return;
        this.#set({ status });
        if (status.status === "linked") this.#onLinked();
        if (changing(status)) await changed;
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (this.#attempt === attempt)
        this.#set({ error: "Could not read the current sign-in step" });
    } finally {
      if (this.#following === attempt) this.#following = null;
    }
  }

  /** Starts a sign-in unless one is still in progress. */
  async start(network: MetaNetwork): Promise<void> {
    if (this.#attempt !== null && !settled(this.#state.status)) return;
    this.#attempt = null;
    this.#set({ ...idle, network, busy: true });
    try {
      const connection = await this.#runtime.open(network);
      const status = await this.#runtime.start(connection);
      const attempt = { connection, attemptId: status.attemptId };
      this.#attempt = attempt;
      this.#show(attempt, status);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ error: "This sign-in could not start" });
    } finally {
      this.#set({ busy: false });
    }
  }

  /** Sends the values typed for the current step, one per field. */
  async submit(values: r<Record<string, string>>): Promise<void> {
    const attempt = this.#attempt;
    const status = this.#state.status;
    if (attempt === null || status?.status !== "input_required") return;
    const fields = status.fields.map((field: r<{ id: string }>) => ({
      id: field.id,
      value: values[field.id] ?? "",
    }));
    if (fields.some((field: r<{ value: string }>) => field.value === "")) {
      this.#set({ error: "Complete every field before continuing" });
      return;
    }
    this.#set({ busy: true, error: "" });
    try {
      const submission = MetaLoginSubmission.assert({
        version: 1,
        connectionId: attempt.connection.connectionId,
        generation: attempt.connection.generation,
        network: status.network,
        attemptId: attempt.attemptId,
        stepToken: status.stepToken,
        fields,
      });
      await this.#runtime.submit(attempt.connection, submission);
      this.#show(
        attempt,
        await this.#runtime.read(attempt.connection, attempt.attemptId),
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ error: "Could not submit this sign-in step" });
    } finally {
      this.#set({ busy: false });
    }
  }

  async cancel(): Promise<void> {
    const attempt = this.#attempt;
    if (attempt === null || settled(this.#state.status)) return;
    this.#set({ busy: true, error: "" });
    try {
      this.#show(
        attempt,
        await this.#runtime.cancel(attempt.connection, attempt.attemptId),
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ error: "Could not cancel this sign-in" });
    } finally {
      this.#set({ busy: false });
    }
  }

  /** Forgets an attempt that ended, so the next visit starts a new one. */
  reset(): void {
    if (this.#attempt !== null && !settled(this.#state.status)) return;
    this.#attempt = null;
    this.#set(idle);
  }
}
