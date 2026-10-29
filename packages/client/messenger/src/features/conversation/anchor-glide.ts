/** How long after a send the growth at the list's end is glided, not scrolled to: the row is laid out in a few events. */
const ARMED_MS = 600;
/** How long after a glide began the list is left to it: the spring's own length (the glide spring settles within it), so no instant scroll cuts it short. */
const RUNS_MS = 800;

/**
 * The send's glide as the anchor keeps it (C150): armed at the tap, it takes the growth at the list's end that follows (the new row
 * and its measure) and hands it to whoever moves the list on its own thread, in place of an instant scroll.
 */
export type Glide = {
  /** The user sent a message: the growth that follows is glided. */
  arm(): void;
  /** Where the growth goes; null takes it away, and the list scrolls to its end at once. */
  to(run: ((by: number) => void) | null): void;
  /** Hands the distance to the list's new end to the glide when a send is armed and the list followed its end: true when it went, false when the list scrolls. */
  take(by: number, follow: boolean): boolean;
  /** Runs a scroll to the end unless a glide is carrying the list there: an instant scroll would cut it short. */
  unlessRunning(scroll: () => void): void;
};

export function glideOf(): Glide {
  let run: ((by: number) => void) | null = null;
  let armedAt = -Infinity;
  let tookAt = -Infinity;
  return {
    arm: () => {
      armedAt = Date.now();
    },
    to: (next) => {
      run = next;
    },
    take: (by, follow) => {
      if (!follow || by === 0 || run === null) return false;
      if (Date.now() - armedAt >= ARMED_MS) return false;
      tookAt = Date.now();
      run(by);
      return true;
    },
    unlessRunning: (scroll) => {
      if (Date.now() - tookAt >= RUNS_MS) scroll();
    },
  };
}
