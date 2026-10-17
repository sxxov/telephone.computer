import * as Sentry from "@sentry/react-native";
import { useMutation } from "@tanstack/react-query";
import { setStringAsync } from "expo-clipboard";
import { useState } from "react";
import type { RowButton } from "../../groups/components/form/rows";

/**
 * "Copy code" as the button at the end of a form row: puts the code on the
 * clipboard, then reads "Copied". The component that calls it is keyed by the
 * code, so a new code starts as "Copy code" again.
 */
export function useCopyCode(code: string): RowButton {
  const [copied, setCopied] = useState(false);
  const copy = useMutation({
    mutationFn: () => setStringAsync(code),
    onSuccess: () => setCopied(true),
    onError: (error: unknown) => Sentry.captureException(error),
  });
  return {
    label: copied ? "Copied" : "Copy code",
    icon: copied ? "check" : "copy",
    disabled: copy.isPending,
    onPress: () => copy.mutate(),
  };
}
