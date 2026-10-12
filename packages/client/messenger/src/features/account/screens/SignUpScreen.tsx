import { useRouter } from "expo-router";
import { useState } from "react";
import { useSignUp } from "../api";
import { Action, Field, FormScreen, Status } from "../components/Form";
import { errorText, failureText, VERIFY_LINK } from "../messages";

export function SignUpScreen() {
  const router = useRouter();
  const signUp = useSignUp();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");

  function submit(): void {
    setStatus("");
    const address = email.trim();
    signUp.mutate(
      { name: name.trim(), email: address, password, callbackURL: VERIFY_LINK },
      {
        onSuccess: (outcome) => {
          if (outcome.kind === "done") {
            setPassword("");
            router.replace({ pathname: "/verify", params: { email: address } });
            return;
          }
          setStatus(failureText(outcome.code, "Could not create the account."));
        },
        onError: (error: unknown) => setStatus(errorText(error)),
      },
    );
  }

  return (
    <FormScreen title="Create an account">
      <Field label="Name" kind="name" value={name} onChange={setName} />
      <Field label="Email" kind="email" value={email} onChange={setEmail} />
      <Field
        label="Password"
        kind="new_password"
        value={password}
        onChange={setPassword}
      />
      <Action
        label="Create account"
        disabled={signUp.isPending}
        onPress={submit}
      />
      <Status text={status} />
      <Action
        quiet
        label="Already have an account? Sign in"
        onPress={() => router.replace("/sign-in")}
      />
    </FormScreen>
  );
}
