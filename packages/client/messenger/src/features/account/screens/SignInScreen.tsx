import { useRouter } from "expo-router";
import { useState } from "react";
import { useSignInWithProvider } from "../api";
import { FormScreen, Status } from "../components/Form";
import { ProviderActions } from "../components/ProviderActions";
import { errorText, failureText } from "../messages";

/** The welcome screen: sign in with Apple (iOS) or Google (C126). */
export function SignInScreen() {
  const router = useRouter();
  const signIn = useSignInWithProvider();
  const [status, setStatus] = useState("");

  return (
    <FormScreen title="telephone.computer">
      <ProviderActions
        verb="Sign in"
        disabled={signIn.isPending}
        onPress={(provider) => {
          setStatus("");
          signIn.mutate(provider, {
            onSuccess: (outcome) => {
              switch (outcome.kind) {
                case "done":
                  if (router.canGoBack()) router.back();
                  else router.replace("/chats");
                  return;
                case "cancelled":
                  return;
                case "failed":
                  setStatus(failureText(outcome.code, "Could not sign in."));
                  return;
              }
            },
            onError: (error: unknown) => setStatus(errorText(error)),
          });
        }}
      />
      <Status text={status} />
    </FormScreen>
  );
}
