import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { useSendVerification } from "../api";
import { Action, Field, FormScreen, Status } from "../components/Form";
import { errorText, failureText, VERIFY_LINK } from "../messages";

type VerifyParams = { email?: string; verified?: string; error?: string };

// Opened after sign-up, and again from the email's link (with `verified`, or
// with Better Auth's `error` when the link was refused).
function summary(params: r<VerifyParams>): string {
  if (params.error !== undefined)
    return "This verification link has expired or was already used. Send a new one.";
  if (params.verified !== undefined)
    return "Your email is verified. Sign in to continue.";
  return "Check your email for a verification link, then sign in.";
}

export function VerifyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<VerifyParams>();
  const resend = useSendVerification();
  const [email, setEmail] = useState(params.email ?? "");
  const [status, setStatus] = useState("");

  function submit(): void {
    setStatus("");
    resend.mutate(
      { email: email.trim(), callbackURL: VERIFY_LINK },
      {
        onSuccess: (outcome) =>
          setStatus(
            outcome.kind === "done"
              ? "If the account needs verifying, a new link is on its way."
              : failureText(outcome.code, "Could not send the email."),
          ),
        onError: (error: unknown) => setStatus(errorText(error)),
      },
    );
  }

  return (
    <FormScreen title="Verify your email">
      <Text>{summary(params)}</Text>
      <Action label="Sign in" onPress={() => router.replace("/sign-in")} />
      <Field label="Email" kind="email" value={email} onChange={setEmail} />
      <Action
        quiet
        label="Send a new verification link"
        disabled={resend.isPending}
        onPress={submit}
      />
      <Status text={status} />
    </FormScreen>
  );
}
