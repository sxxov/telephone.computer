export interface Clock {
  now(): number;
}

export const systemClock: r<Clock> = { now: () => Date.now() };
