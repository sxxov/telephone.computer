import { useRouter } from "expo-router";
import { useState } from "react";
import { useSignIn } from "../api";
import { Action, Field, FormScreen, Status } from "../components/Form";
import { errorText, failureText } from "../messages";

export function SignInScreen() {
  const router = useRouter();
  const signIn = useSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");
  const [unverified, setUnverified] = useState(false);

  function submit(): void {
    setStatus("");
    signIn.mutate(
      { email: email.trim(), password },
      {
        onSuccess: (outcome) => {
          if (outcome.kind === "done") {
            setPassword("");
            if (router.canGoBack()) router.back();
            else router.replace("/chats");
            return;
          }
          setUnverified(outcome.code === "EMAIL_NOT_VERIFIED");
          setStatus(failureText(outcome.code, "Could not sign in."));
        },
        onError: (error: unknown) => setStatus(errorText(error)),
      },
    );
  }

  return (
    <FormScreen title="Sign in">
      <Field label="Email" kind="email" value={email} onChange={setEmail} />
      <Field
        label="Password"
        kind="password"
        value={password}
        onChange={setPassword}
      />
      <Action label="Sign in" disabled={signIn.isPending} onPress={submit} />
      <Status text={status} />
      {unverified && (
        <Action
          quiet
          label="Resend the verification email"
          onPress={() =>
            router.push({
              pathname: "/verify",
              params: { email: email.trim() },
            })
          }
        />
      )}
      <Action
        quiet
        label="Create an account"
        onPress={() => router.replace("/sign-up")}
      />
      <Action
        quiet
        label="Forgot password?"
        onPress={() => router.push("/reset-password")}
      />
    </FormScreen>
  );
}
