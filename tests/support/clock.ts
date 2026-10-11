export function createManualClock(initialMs = 0) {
  if (!Number.isFinite(initialMs)) throw new RangeError("Invalid clock time");
  let now = initialMs;
  return {
    now: () => now,
    set: (ms: number) => {
      if (!Number.isFinite(ms)) throw new RangeError("Invalid clock time");
      now = ms;
    },
    advance: (ms: number) => {
      if (!Number.isFinite(ms) || ms < 0 || !Number.isFinite(now + ms))
        throw new RangeError("Invalid clock advance");
      now += ms;
    },
  };
}
