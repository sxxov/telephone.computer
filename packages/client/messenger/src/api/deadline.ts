/**
 * A signal that aborts after `ms`. React Native's AbortSignal has no `timeout`, so a timer aborts a
 * controller; `clear` stops the timer once the work it bounded is over.
 */
export function deadline(ms: number): {
  signal: AbortSignal;
  clear: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}
