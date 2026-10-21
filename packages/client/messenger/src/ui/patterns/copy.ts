/** The words the shared patterns say themselves. */
export const CODE_WORDS = {
  copied: "Copied",
  expired: "Code expired",
} as const;

/** "Expires in 2:41": the time left, rounded up to the second. */
export function countdown(remainingMs: number): string {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const rest = String(seconds % 60).padStart(2, "0");
  return `Expires in ${String(Math.floor(seconds / 60))}:${rest}`;
}

/** What a screen reader says for a code: each character on its own, a pause between its groups ("K 7 Q 2, 9 X M B"). */
export function spelled(code: string): string {
  return code
    .split("-")
    .map((group: string) => [...group].join(" "))
    .join(", ");
}
