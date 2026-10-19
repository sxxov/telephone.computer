import type { AuthProvider } from "@common/contracts/http/auth";
import { View } from "react-native";
import { ActivityLabel } from "../../../../ui/components/ActivityLabel";
import { AppleSignInButton } from "../../../../ui/components/AppleSignInButton";
import { GoogleSignInButton } from "../../../../ui/components/GoogleSignInButton";
import { sheetColor } from "../../../../ui/components/Sheet";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";

type SignInSheetProps = {
  /** Which providers this build can sign in with. */
  providers: { apple: boolean; google: boolean };
  /** A sign-in is under way: the buttons wait and the wait is shown. */
  signingIn: boolean;
  onChoose: (provider: AuthProvider) => void;
};

/**
 * The body of the sign-in sheet: why to sign in, and the providers' own
 * buttons (Apple's on iOS, Google's where the build has it). It is not the
 * first run: nothing here asks for a name or links an app.
 */
export function SignInSheet(props: r<SignInSheetProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        padding: theme.space.xl,
        gap: theme.space.md,
        backgroundColor: sheetColor(theme),
      }}
    >
      <Text role="callout" color="mutedForeground">
        Sign in to create Spaces and use reply suggestions.
      </Text>
      {props.signingIn && <ActivityLabel label="Signing in…" />}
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
        <Text role="callout" color="mutedForeground">
          Google is not available in this build.
        </Text>
      )}
    </View>
  );
}
