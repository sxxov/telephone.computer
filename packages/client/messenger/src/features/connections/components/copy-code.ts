import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { copyText } from "../../../lib/platform/clipboard";

/** What the copy icon needs: whether the code was copied, whether a copy is running, and the copy itself. */
type CopyCode = { copied: boolean; pending: boolean; copy: () => void };

/**
 * The copy icon next to the code: puts the code on the clipboard, then says it
 * was copied. A copy the system would not take is reported by `copyText` and
 * is not said to be copied. The component that calls it is keyed by the code,
 * so a new code starts as not copied.
 */
export function useCopyCode(code: string): CopyCode {
  const [copied, setCopied] = useState(false);
  const copy = useMutation({
    mutationFn: () => copyText(code),
    onSuccess: (done: boolean) => setCopied(done),
  });
  return { copied, pending: copy.isPending, copy: () => copy.mutate() };
}
