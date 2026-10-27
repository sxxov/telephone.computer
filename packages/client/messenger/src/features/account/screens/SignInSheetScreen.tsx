import type { AuthProvider } from "@common/contracts/http/auth";
import { useRouter } from "expo-router";
import { SheetScreen, useBarActions } from "../../../ui";
import { useSignInWithProvider } from "../api";
import { SignInSheet } from "../components/settings/SignInSheet";
import { signInSheetStep } from "../components/settings/sign-in-sheet";
import { SHEET_PROVIDERS, tellSignInFailure } from "../sign-in-providers";
import { errorText } from "../messages";
import type { SignInOutcome } from "../sign-in";

/**
 * The sheet Settings opens to sign in (`/settings/sign-in`): the kit's sheet
 * with its title on both platforms and the bar's Close, over the provider
 * buttons. A sign-in that goes through closes it; one that fails says why in
 * the app's dialog.
 */
export function SignInSheetScreen() {
  const router = useRouter();
  const signIn = useSignInWithProvider();
  const bar = useBarActions({ close: () => router.back() });
  const choose = (provider: AuthProvider) => {
    signIn.mutate(provider, {
      onSuccess: (outcome: r<SignInOutcome>) => {
        const step = signInSheetStep(outcome);
        if (step.kind === "close") router.back();
        else if (step.kind === "failed") tellSignInFailure(step.message);
      },
      onError: (error: unknown) => tellSignInFailure(errorText(error)),
    });
  };
  return (
    <SheetScreen title="Sign In" fit>
      {bar}
      <SignInSheet
        providers={SHEET_PROVIDERS}
        signingIn={signIn.isPending}
        onChoose={choose}
      />
    </SheetScreen>
  );
}
