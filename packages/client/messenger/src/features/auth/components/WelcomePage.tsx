import type { AuthProvider } from "@common/contracts/http/auth";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { AppleSignInButton } from "../../../ui/components/AppleSignInButton";
import { BottomDock } from "../../../ui/components/BottomDock";
import { GoogleSignInButton } from "../../../ui/components/GoogleSignInButton";
import { Logo } from "../../../ui/components/Logo";
import { HIDDEN } from "../../../ui/components/a11y";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { WelcomeArt } from "./Illustrations";

function Brand() {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.sm,
        // The title follows the bar item on Android: keep them apart.
        paddingRight: theme.space.lg,
      }}
    >
      <Logo variant="mark" size={32} />
      <View {...HIDDEN}>
        <Text role="headline">telephone.computer</Text>
      </View>
    </View>
  );
}

type WelcomePageProps = {
  /** Which providers this build can sign in with. */
  providers: { apple: boolean; google: boolean };
  /** A sign-in is under way: the buttons wait and the wait is shown. */
  signingIn: boolean;
  onChoose: (provider: AuthProvider) => void;
};

/**
 * The page of FTUE01, the welcome: "Continue with Apple" (iOS) and "Continue
 * with Google", the providers' own buttons, under the terms line. Both cover
 * new and returning people (C126); no email or password is asked. The app's
 * name is a bar item, the title is the bar's large title. A sign-in under way
 * shows the system spinner, so the wait is never silent.
 */
export function WelcomePage(props: r<WelcomePageProps>) {
  return (
    <FirstRunPage
      title="All Your Chats"
      subtitle="Together in one place, with a memory that helps you reply."
      illustration={<WelcomeArt />}
      topLeft={<Brand />}
      dock={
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
      }
    />
  );
}
