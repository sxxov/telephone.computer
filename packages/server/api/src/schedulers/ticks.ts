export function startJobTicks(sweepMs: number, signal: AbortSignal) {
  const events = new EventTarget();
  const timer = setInterval(
    () => events.dispatchEvent(new Event("tick")),
    sweepMs,
  );
  function stop() {
    clearInterval(timer);
    signal.removeEventListener("abort", stop);
  }
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  return { events, stop };
}
