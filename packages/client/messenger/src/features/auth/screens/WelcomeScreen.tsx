import type { AuthProvider } from "@common/contracts/http/auth";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { dialogs } from "../../../ui";
import { useSignInWithProvider } from "../../account/api";
import { errorText } from "../../account/messages";
import { tellSignInFailure } from "../../account/sign-in-providers";
import type { SignInOutcome } from "../../account/sign-in";
import { useLinkedAccounts } from "../../connections/api";
import { WelcomePage } from "../components/WelcomePage";
import { firstRun } from "../first-run";
import { LEGAL_NOT_YET, type LegalPage } from "../legal";
import { profileDraft } from "../profile";
import { signInProviders } from "../providers";
import { afterSignIn, waitsForLinkedApps } from "../sign-in-step";

/** A legal page the person asked for, which is not published yet: says when it will be. */
function showLegal(page: LegalPage): void {
  void dialogs.tell(LEGAL_NOT_YET[page]);
}

/** FTUE01's screen: signs in with the provider chosen, and goes on to the first run. */
export function WelcomeScreen() {
  const router = useRouter();
  const signIn = useSignInWithProvider();
  const linked = useLinkedAccounts();
  // A sign-in that answered before the phone read its linked chat apps decides when it has (WE3).
  const [waiting, setWaiting] = useState<{
    outcome: r<SignInOutcome>;
    provider: AuthProvider;
  } | null>(null);
  useEffect(() => {
    firstRun.begin();
  }, []);
  const finished = (outcome: r<SignInOutcome>, provider: AuthProvider) => {
    const next = afterSignIn(outcome, provider, linked.accounts.length);
    switch (next.kind) {
      case "stay":
        return;
      case "failed":
        tellSignInFailure(next.message);
        return;
      case "go":
        if (next.name !== null)
          profileDraft.prefill(next.name.value, next.name.source);
        if (next.finish) firstRun.finish();
        router.replace(next.path);
        return;
    }
  };
  useEffect(() => {
    if (waiting === null || linked.inventory === "loading") return;
    setWaiting(null);
    finished(waiting.outcome, waiting.provider);
  }, [waiting, linked.inventory]);
  const choose = (provider: AuthProvider) => {
    signIn.mutate(provider, {
      onSuccess: (outcome: r<SignInOutcome>) => {
        if (waitsForLinkedApps(outcome, linked.inventory))
          setWaiting({ outcome, provider });
        else finished(outcome, provider);
      },
      onError: (error: unknown) => tellSignInFailure(errorText(error)),
    });
  };
  return (
    <WelcomePage
      providers={signInProviders()}
      signingIn={signIn.isPending}
      onChoose={choose}
      onLegal={showLegal}
    />
  );
}
