import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { useRequestPasswordReset, useResetPassword } from "../api";
import { Action, Field, FormScreen, Status } from "../components/Form";
import { errorText, failureText, RESET_LINK } from "../messages";

function RequestReset() {
  const request = useRequestPasswordReset();
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("");
  return (
    <FormScreen title="Reset your password">
      <Field label="Email" kind="email" value={email} onChange={setEmail} />
      <Action
        label="Send a reset link"
        disabled={request.isPending}
        onPress={() =>
          request.mutate(
            { email: email.trim(), redirectTo: RESET_LINK },
            {
              onSuccess: (outcome) =>
                setStatus(
                  outcome.kind === "done"
                    ? "If this account exists, a reset link is on its way."
                    : failureText(outcome.code, "Could not send the link."),
                ),
              onError: (error: unknown) => setStatus(errorText(error)),
            },
          )
        }
      />
      <Status text={status} />
    </FormScreen>
  );
}

function SetPassword({ token }: r<{ token: string }>) {
  const router = useRouter();
  const reset = useResetPassword();
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");
  const [done, setDone] = useState(false);
  return (
    <FormScreen title="Choose a new password">
      <Field
        label="New password"
        kind="new_password"
        value={password}
        onChange={setPassword}
      />
      <Action
        label="Set new password"
        disabled={reset.isPending || done}
        onPress={() =>
          reset.mutate(
            { newPassword: password, token },
            {
              onSuccess: (outcome) => {
                setPassword("");
                setDone(outcome.kind === "done");
                setStatus(
                  outcome.kind === "done"
                    ? "Password updated. Sign in again."
                    : failureText(outcome.code, "Could not set the password."),
                );
              },
              onError: (error: unknown) => setStatus(errorText(error)),
            },
          )
        }
      />
      <Status text={status} />
      {done && (
        <Action label="Sign in" onPress={() => router.replace("/sign-in")} />
      )}
    </FormScreen>
  );
}

/** Asks for a reset link, or sets the password when opened from one. */
export function ResetPasswordScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  return token === undefined || token === "" ? (
    <RequestReset />
  ) : (
    <SetPassword token={token} />
  );
}
