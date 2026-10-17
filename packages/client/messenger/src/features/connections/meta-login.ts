import type {
  LocalConnection,
  MetaLoginStatus,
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
  /**
   * The person finished on the provider's page: the connector reads the
   * window's cookies on this phone and goes on with them. The cookies are not
   * a parameter and not an answer; a window that does not hold the sign-in yet
   * answers with the same step and a notice.
   */
  finish(
    connection: r<LocalConnection>,
    attemptId: string,
    stepToken: string,
  ): Promise<MetaLoginStatus>;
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
  return status?.status === "starting" || status?.status === "cancelling";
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
 * lifetime, so leaving the screen does not lose a step in progress. The
 * sign-in is the provider's own page in a window: nothing typed there, and
 * none of the window's cookies, is ever in this state.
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

  /**
   * The person finished on the provider's page, or the page reached the signed-in
   * address: the connector reads the window's cookies and goes on. One finish at a time.
   */
  async finish(): Promise<void> {
    const attempt = this.#attempt;
    const status = this.#state.status;
    if (
      attempt === null ||
      status?.status !== "web_login_required" ||
      this.#state.busy
    )
      return;
    this.#set({ busy: true, error: "" });
    try {
      this.#show(
        attempt,
        await this.#runtime.finish(
          attempt.connection,
          attempt.attemptId,
          status.stepToken,
        ),
      );
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#set({ error: "Could not finish this sign-in" });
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
