import { Watchdog, type Timers } from "../../../timers";

/**
 * How long a dismissal waits for a button's press to arrive before it counts
 * as the person leaving without choosing. The system reports the press and the
 * closing as two events whose order is not promised; both arrive within one
 * turn of the native side, so this is only long enough to see the other one.
 */
const GRACE_MS = 250;

/**
 * Tells the person leaving a native dialog (a tap outside an action sheet)
 * from a button they chose. A choice closes the dialog too, and its own press
 * runs the action, so the closing after it is not a cancel; a closing with no
 * choice is, and runs `cancel` once.
 */
export class DismissGuard {
  readonly #watch: Watchdog;
  readonly #cancel: () => void;
  readonly #graceMs: number;
  #chose = false;

  constructor(timers: r<Timers>, cancel: () => void, graceMs = GRACE_MS) {
    this.#watch = new Watchdog(timers);
    this.#cancel = cancel;
    this.#graceMs = graceMs;
  }

  /** The dialog is on screen again: no choice has been made yet. */
  reset(): void {
    this.#watch.disarm();
    this.#chose = false;
  }

  /** A button of the dialog was pressed. */
  chose(): void {
    this.#chose = true;
  }

  /** The system closed the dialog. */
  dismissed(): void {
    this.#watch.arm(this.#graceMs, () => {
      const chose = this.#chose;
      this.#chose = false;
      if (!chose) this.#cancel();
    });
  }

  /** The dialog's view is gone: nothing is left to report. */
  dispose(): void {
    this.#watch.disarm();
  }
}
