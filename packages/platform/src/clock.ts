/**
 * @public
 * card interface; first consumers P1-05/P1-07; remove this tag when consumed
 */
export interface Clock {
  now(): number;
}

export const systemClock: r<Clock> = { now: () => Date.now() };
