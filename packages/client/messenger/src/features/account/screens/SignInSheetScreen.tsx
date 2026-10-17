import type { AuthProvider } from "@common/contracts/http/auth";
import { useRouter } from "expo-router";
import { Alert } from "react-native";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../../auth/native-providers";
import { SheetClose } from "../../memories/components/SheetClose";
import { useSignInWithProvider } from "../api";
import { SignInSheet } from "../components/settings/SignInSheet";
import { signInSheetStep } from "../components/settings/sign-in-sheet";
import { errorText } from "../messages";
import type { SignInOutcome } from "../sign-in";

/** A sign-in that failed, in the system's own alert: the reason, and what to do about it. */
function showFailure(message: string): void {
  Alert.alert("Couldn't Sign In", message);
}

/**
 * The sheet Settings opens to sign in (`/settings/sign-in`): the provider
 * buttons under the sheet's bar, which has the system Close button. A
 * sign-in that goes through closes it.
 */
export function SignInSheetScreen() {
  const router = useRouter();
  const signIn = useSignInWithProvider();
  const choose = (provider: AuthProvider) => {
    signIn.mutate(provider, {
      onSuccess: (outcome: r<SignInOutcome>) => {
        const step = signInSheetStep(outcome);
        if (step.kind === "close") router.back();
        else if (step.kind === "failed") showFailure(step.message);
      },
      onError: (error: unknown) => showFailure(errorText(error)),
    });
  };
  return (
    <>
      <SheetClose />
      <SignInSheet
        providers={{
          apple: appleSignInAvailable,
          google: googleSignInAvailable,
        }}
        signingIn={signIn.isPending}
        onChoose={choose}
      />
    </>
  );
}
