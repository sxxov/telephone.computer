import * as Sentry from "@sentry/react-native";
import { useMutation } from "@tanstack/react-query";
import { setStringAsync } from "expo-clipboard";
import { useState } from "react";

/** What the copy icon needs: whether the code was copied, whether a copy is running, and the copy itself. */
type CopyCode = { copied: boolean; pending: boolean; copy: () => void };

/**
 * The copy icon next to the code: puts the code on the clipboard, then says it
 * was copied. The component that calls it is keyed by the code, so a new code
 * starts as not copied.
 */
export function useCopyCode(code: string): CopyCode {
  const [copied, setCopied] = useState(false);
  const copy = useMutation({
    mutationFn: () => setStringAsync(code),
    onSuccess: () => setCopied(true),
    onError: (error: unknown) => Sentry.captureException(error),
  });
  return { copied, pending: copy.isPending, copy: () => copy.mutate() };
}
