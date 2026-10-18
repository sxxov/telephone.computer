import type { AuthProvider } from "@common/contracts/http/auth";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { AppleSignInButton } from "../../../ui/components/AppleSignInButton";
import { BottomDock } from "../../../ui/components/BottomDock";
import { GoogleSignInButton } from "../../../ui/components/GoogleSignInButton";
import { Logo } from "../../../ui/components/Logo";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

/** The lockup's drawn height: the mark over the wordmark, the one thing on the page. */
const LOCKUP_HEIGHT = 120;

type WelcomePageProps = {
  /** Which providers this build can sign in with. */
  providers: { apple: boolean; google: boolean };
  /** A sign-in is under way: the buttons wait and the wait is shown. */
  signingIn: boolean;
  onChoose: (provider: AuthProvider) => void;
};

/**
 * The page of FTUE01, the welcome (C137): no bar, the logo with its wordmark
 * in the middle of the page, and the sign-in buttons under it: "Continue with
 * Apple" (iOS) and "Continue with Google", the providers' own buttons, under
 * the terms line. Both cover new and returning people (C126); no email or
 * password is asked. A sign-in under way shows the system spinner, so the
 * wait is never silent. The route hides the bar (`app/onboarding/_layout.tsx`).
 */
export function WelcomePage(props: r<WelcomePageProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens.background }}>
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingTop: insets.top,
        }}
      >
        <Logo variant="lockup" size={LOCKUP_HEIGHT} />
      </View>
      <BottomDock>
        {props.signingIn && <ActivityLabel label="Signing in…" />}
        <Text role="caption" color="mutedForeground" center>
          By continuing you agree to the Terms of Service and Privacy Policy.
        </Text>
        {props.providers.apple && (
          <AppleSignInButton
            disabled={props.signingIn}
            onPress={() => props.onChoose("apple")}
          />
        )}
        {props.providers.google ? (
          <GoogleSignInButton
            disabled={props.signingIn}
            onPress={() => props.onChoose("google")}
          />
        ) : (
          <Text role="callout" color="mutedForeground" center>
            Google is not available in this build.
          </Text>
        )}
      </BottomDock>
    </View>
  );
}
