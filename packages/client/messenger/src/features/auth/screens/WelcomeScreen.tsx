import type { AuthProvider } from "@common/contracts/http/auth";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { Alert } from "react-native";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../../auth/native-providers";
import { useSignInWithProvider } from "../../account/api";
import { errorText } from "../../account/messages";
import type { SignInOutcome } from "../../account/sign-in";
import { useLinkedAccounts } from "../../connections/api";
import { WelcomePage } from "../components/WelcomePage";
import { firstRun } from "../first-run";
import { profileDraft } from "../profile";
import { afterSignIn } from "../sign-in-step";

/** A sign-in that failed, in the system's own alert: the reason, and what to do about it. */
function showFailure(message: string): void {
  Alert.alert("Couldn't Sign In", message);
}

/** FTUE01's screen: signs in with the provider chosen, and goes on to the first run. */
export function WelcomeScreen() {
  const router = useRouter();
  const signIn = useSignInWithProvider();
  const linked = useLinkedAccounts();
  useEffect(() => {
    firstRun.begin();
  }, []);
  const finished = (outcome: r<SignInOutcome>, provider: AuthProvider) => {
    const next = afterSignIn(outcome, provider, linked.accounts.length);
    switch (next.kind) {
      case "stay":
        return;
      case "failed":
        showFailure(next.message);
        return;
      case "go":
        if (next.name !== null)
          profileDraft.prefill(next.name.value, next.name.source);
        if (next.finish) firstRun.finish();
        router.replace(next.path);
        return;
    }
  };
  const choose = (provider: AuthProvider) => {
    signIn.mutate(provider, {
      onSuccess: (outcome: r<SignInOutcome>) => finished(outcome, provider),
      onError: (error: unknown) => showFailure(errorText(error)),
    });
  };
  return (
    <WelcomePage
      providers={{
        apple: appleSignInAvailable,
        google: googleSignInAvailable,
      }}
      signingIn={signIn.isPending}
      onChoose={choose}
    />
  );
}
