import * as Sentry from "@sentry/react-native";
import { useMutation } from "@tanstack/react-query";
import { setStringAsync } from "expo-clipboard";
import { useState } from "react";
import { PillButton } from "../../../ui/components/PillButton";

/**
 * "Copy code": puts the code on the clipboard, then reads "Copied". Key it by
 * the code, so a new code starts as "Copy code" again.
 */
export function CopyCodeButton(props: r<{ code: string }>) {
  const [copied, setCopied] = useState(false);
  const copy = useMutation({
    mutationFn: () => setStringAsync(props.code),
    onSuccess: () => setCopied(true),
    onError: (error: unknown) => Sentry.captureException(error),
  });
  return (
    <PillButton
      variant="text"
      icon={copied ? "check" : "copy"}
      label={copied ? "Copied" : "Copy code"}
      disabled={copy.isPending}
      onPress={() => copy.mutate()}
    />
  );
}
