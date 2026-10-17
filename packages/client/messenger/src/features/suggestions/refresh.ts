import type { SyncStatusChange } from "@common/contracts/native/sync";
import type { Timers } from "../../timers";
import type { ReadConnection } from "../../native/read-model";

/** Whether a sync status hint is about this connection. */
export function isAbout(
  change: r<SyncStatusChange>,
  connection: r<ReadConnection>,
): boolean {
  return (
    change.network === connection.network &&
    change.connectionId === connection.connectionId &&
    change.generation === connection.generation
  );
}

/**
 * Turns a stream of hints into reads: the first runs at once, and later ones
 * at most once per `minMs`, the last hint of an interval running when it ends,
 * so a message that became readable in the middle of one is never missed.
 */
export class RefreshThrottle {
  readonly #timers: r<Timers>;
  readonly #minMs: number;
  readonly #run: () => void;
  #lastRun: number | null = null;
  #cancel: (() => void) | null = null;

  constructor(timers: r<Timers>, minMs: number, run: () => void) {
    this.#timers = timers;
    this.#minMs = minMs;
    this.#run = run;
  }

  hint(): void {
    // One run already waits for the end of the interval.
    if (this.#cancel !== null) return;
    const wait =
      this.#lastRun === null
        ? 0
        : this.#lastRun + this.#minMs - this.#timers.now();
    if (wait <= 0) {
      this.#now();
      return;
    }
    this.#cancel = this.#timers.after(wait, () => {
      this.#cancel = null;
      this.#now();
    });
  }

  #now(): void {
    this.#lastRun = this.#timers.now();
    this.#run();
  }

  stop(): void {
    this.#cancel?.();
    this.#cancel = null;
  }
}
