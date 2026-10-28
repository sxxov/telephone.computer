import type { JoinGroupResult } from "@common/contracts/http/groups";

/**
 * Where an opened Space invite link has got to. The link carries a token and
 * nothing else, so it is held here until the phone can use it: a phone that is
 * signed out signs in first, and a phone in its first run finishes it, so a
 * link never pulls the person out of setup. Only a failed join is shown; a
 * join that worked opens the Space.
 */
export type InviteState =
  | { readonly kind: "idle" }
  | { readonly kind: "held"; readonly token: string }
  | { readonly kind: "joining"; readonly token: string }
  | {
      readonly kind: "failed";
      readonly token: string;
      /** The link no longer works, the Space is full (C134), the service is busy, or the call did not get through. */
      readonly reason: "invalid" | "full" | "busy" | "error";
    };

class PendingInvite {
  #state: InviteState = { kind: "idle" };
  readonly #listeners = new Set<() => void>();

  readonly getState = (): InviteState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(state: InviteState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }

  /** A link was opened: keep its token until the join can run. A join already under way is left alone. */
  hold(token: string): void {
    const now = this.#state;
    if (now.kind === "joining" || (now.kind === "held" && now.token === token))
      return;
    this.#set({ kind: "held", token });
  }

  /** Takes the held token for a join now, or null when nothing is held. */
  start(): string | null {
    const now = this.#state;
    if (now.kind !== "held") return null;
    this.#set({ kind: "joining", token: now.token });
    return now.token;
  }

  /** The server answered; the Space's id when the join worked, so the app can open it. */
  settle(result: r<JoinGroupResult>): string | null {
    const now = this.#state;
    if (now.kind !== "joining") return null;
    if (result.kind === "joined" || result.kind === "existing") {
      this.#set({ kind: "idle" });
      return result.groupId;
    }
    this.#set({
      kind: "failed",
      token: now.token,
      reason:
        result.kind === "capacity_exhausted"
          ? "busy"
          : result.kind === "seat_limit"
            ? "full"
            : "invalid",
    });
    return null;
  }

  /** The call did not get through; the token is kept for another try. */
  fail(): void {
    const now = this.#state;
    if (now.kind === "joining")
      this.#set({ kind: "failed", token: now.token, reason: "error" });
  }

  /**
   * The account could not be read, so the held link cannot be joined: the join screen says "Could not join" with Try
   * again, and does not wait on a spinner for good. A link not held (joining, failed, none) is left alone.
   */
  unreachable(): void {
    const now = this.#state;
    if (now.kind === "held")
      this.#set({ kind: "failed", token: now.token, reason: "error" });
  }

  /** Tries a failed join again, unless the link itself was refused; a full Space may have room by then. */
  retry(): void {
    const now = this.#state;
    if (now.kind === "failed" && now.reason !== "invalid")
      this.#set({ kind: "held", token: now.token });
  }

  /** Lets the link go. */
  dismiss(): void {
    this.#set({ kind: "idle" });
  }
}

export const pendingInvite = new PendingInvite();

/**
 * The token to join with now: one is held, and the phone is not in its first
 * run (a signed-in phone is checked by who calls this).
 */
export function readyToJoin(
  state: r<InviteState>,
  firstRunActive: boolean,
): string | null {
  return state.kind === "held" && !firstRunActive ? state.token : null;
}

/**
 * Joins with the held token and says which Space to open: its id when the join
 * worked, null when it did not (the state then says why). A call that does not
 * get through is reported and leaves the token held for another try.
 */
export function runHeldJoin(
  join: (token: string) => Promise<JoinGroupResult>,
  report: (error: unknown) => void,
  listed: (groupId: string) => Promise<void> = () => Promise.resolve(),
): Promise<string | null> {
  const token = pendingInvite.start();
  if (token === null) return Promise.resolve(null);
  return join(token).then(
    async (result: r<JoinGroupResult>) => {
      // The join page keeps "Joining…" until the Spaces list holds the Space, so the Space opens on its real profile
      // and not on a second wait for what the join has just made known (JN4, C146).
      if (result.kind === "joined" || result.kind === "existing")
        await listed(result.groupId);
      return pendingInvite.settle(result);
    },
    (error: unknown) => {
      report(error);
      pendingInvite.fail();
      return null;
    },
  );
}

/** What the join screen says. */
export type JoinViewState =
  "joining" | "not_a_link" | "invalid" | "full" | "busy" | "error";

/** The join screen's state: the opened link may not hold a token at all. */
export function joinViewState(
  token: string | null,
  state: r<InviteState>,
): JoinViewState {
  if (token === null) return "not_a_link";
  return state.kind === "failed" ? state.reason : "joining";
}
