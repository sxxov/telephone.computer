import type { AuthProvider } from "@common/contracts/http/auth";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../../auth/native-providers";
import { AppleSignInButton } from "../../../ui/components/AppleSignInButton";
import { BottomDock } from "../../../ui/components/BottomDock";
import { GoogleSignInButton } from "../../../ui/components/GoogleSignInButton";
import { Logo } from "../../../ui/components/Logo";
import { HIDDEN } from "../../../ui/components/a11y";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { useSignInWithProvider } from "../../account/api";
import { errorText } from "../../account/messages";
import type { SignInOutcome } from "../../account/sign-in";
import { useLinkedAccounts } from "../../connections/api";
import { WelcomeArt } from "../components/Illustrations";
import { firstRun } from "../first-run";
import { profileDraft } from "../profile";
import { afterSignIn } from "../sign-in-step";

/** The height of the terms line and each stacked button with its gap, for the page's bottom clearance. */
const TERMS_HEIGHT = 36;
const BUTTON_AND_GAP = 60;
const STATUS_HEIGHT = 26;

function Brand() {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.sm,
      }}
    >
      <Logo variant="mark" size={32} />
      <View {...HIDDEN}>
        <Text role="headline">telephone.computer</Text>
      </View>
    </View>
  );
}

/**
 * FTUE01, the welcome: "Continue with Apple" (iOS) and "Continue with
 * Google", the providers' own buttons. Both cover new and returning people
 * (C126); no email or password is asked.
 */
export function WelcomeScreen() {
  const router = useRouter();
  const signIn = useSignInWithProvider();
  const linked = useLinkedAccounts();
  const [status, setStatus] = useState("");
  useEffect(() => {
    firstRun.begin();
  }, []);
  const finished = (outcome: r<SignInOutcome>, provider: AuthProvider) => {
    const next = afterSignIn(outcome, provider, linked.accounts.length);
    switch (next.kind) {
      case "stay":
        return;
      case "failed":
        setStatus(next.message);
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
    setStatus("");
    signIn.mutate(provider, {
      onSuccess: (outcome: r<SignInOutcome>) => finished(outcome, provider),
      onError: (error: unknown) => setStatus(errorText(error)),
    });
  };
  const buttons = (appleSignInAvailable ? 1 : 0) + 1;
  return (
    <FirstRunPage
      title="All Your Chats"
      subtitle="Together in one place, with a memory that helps you reply."
      illustration={<WelcomeArt />}
      topLeft={<Brand />}
      dockHeight={
        TERMS_HEIGHT +
        buttons * BUTTON_AND_GAP +
        (status === "" ? 0 : STATUS_HEIGHT)
      }
      dock={
        <BottomDock extraHeight={buttons * BUTTON_AND_GAP}>
          {status !== "" && (
            <Text role="callout" color="error" center>
              {status}
            </Text>
          )}
          <Text role="caption" color="labelSecondary" center>
            By continuing you agree to the Terms of Service and Privacy Policy.
          </Text>
          {appleSignInAvailable && (
            <AppleSignInButton
              disabled={signIn.isPending}
              onPress={() => choose("apple")}
            />
          )}
          {googleSignInAvailable ? (
            <GoogleSignInButton
              disabled={signIn.isPending}
              onPress={() => choose("google")}
            />
          ) : (
            <Text role="callout" color="labelSecondary" center>
              Google is not available in this build.
            </Text>
          )}
        </BottomDock>
      }
    />
  );
}
