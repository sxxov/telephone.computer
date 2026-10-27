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

/** The words of the sign-in buttons' block. */
export const SIGN_IN_WORDS = {
  signingIn: "Signing in…",
  googleUnavailable: "Google is not available in this build.",
  agree: "By continuing you agree to the",
  terms: "Terms of Service",
  and: "and",
  privacy: "Privacy Policy",
} as const;

/** The words a plan's card says itself. */
export const CHOICE_WORDS = {
  current: "Current plan",
} as const;
