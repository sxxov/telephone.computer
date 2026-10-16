import { useMemo, useState } from "react";
import type { SuggestionTarget } from "../suggestions/requests";

/**
 * Whether the reply sheet is open, and for which message. The conversation
 * opens it (the inline card's faded suggestion) and hides that message's card
 * meanwhile; the sheet itself is built where it is shown (UI-04).
 */
export type ReplySheet = {
  /** The message the sheet shows suggestions for; null while it is closed. */
  readonly target: SuggestionTarget | null;
  open(target: r<SuggestionTarget>): void;
  close(): void;
};

export function useReplySheet(): ReplySheet {
  const [target, setTarget] = useState<SuggestionTarget | null>(null);
  return useMemo(
    () => ({
      target,
      open: (next: r<SuggestionTarget>) => setTarget({ ...next }),
      close: () => setTarget(null),
    }),
    [target],
  );
}
