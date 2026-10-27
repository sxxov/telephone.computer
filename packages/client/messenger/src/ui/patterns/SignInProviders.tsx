import type { AuthProvider } from "@common/contracts/http/auth";
import { View } from "react-native";
import { AppleSignInButton } from "./native/AppleSignInButton";
import { GoogleSignInButton } from "./native/GoogleSignInButton";
import { tieWords } from "../../lib/tie";
import { LinkText } from "../controls/LinkText";
import { Spinner } from "../feedback/Spinner";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";
import { SIGN_IN_WORDS } from "./copy";

/** The two pages the terms line links to. */
type LegalPage = "terms" | "privacy";

export type SignInProvidersProps = {
  /** Which providers this build can sign in with. */
  providers: { apple: boolean; google: boolean };
  /** A sign-in is under way: the buttons wait and the wait is shown. */
  signingIn: boolean;
  onChoose: (provider: AuthProvider) => void;
  /** The terms line above the buttons, its two pages as links (the welcome page). */
  legal?: { onOpen: (page: LegalPage) => void };
};

/**
 * "By continuing you agree to the Terms of Service and Privacy Policy.", the
 * pages as links in the sentence. Each link's words are tied (a link never
 * breaks across lines), and "and" is tied to the second link, so a sentence
 * that wraps breaks before "and", never leaving "Policy." alone (AD0-97).
 */
function Terms(props: r<{ onOpen: (page: LegalPage) => void }>) {
  return (
    <Text textStyle="caption" tone="secondary" align="center">
      {`${SIGN_IN_WORDS.agree} `}
      <LinkText
        label={tieWords(SIGN_IN_WORDS.terms)}
        accessibilityLabel={SIGN_IN_WORDS.terms}
        onPress={() => props.onOpen("terms")}
      />
      {` ${SIGN_IN_WORDS.and}\u00A0`}
      <LinkText
        label={tieWords(SIGN_IN_WORDS.privacy)}
        accessibilityLabel={SIGN_IN_WORDS.privacy}
        onPress={() => props.onOpen("privacy")}
      />
      .
    </Text>
  );
}

/**
 * The sign-in buttons, one block wherever the app asks someone to sign in
 * (the welcome page and the sign-in sheet, DC-29): the terms line when the
 * page has one, the wait while a sign-in runs, then "Continue with Apple"
 * where the phone has it and "Continue with Google", each in its provider's
 * own artwork (C137), or a line that this build has no Google. Both cover
 * new and returning people (C126); no email or password is asked.
 */
export function SignInProviders(props: r<SignInProvidersProps>) {
  const theme = useTheme();
  const { providers, signingIn } = props;
  return (
    <View style={{ gap: theme.layout.item }}>
      {props.legal === undefined ? null : <Terms onOpen={props.legal.onOpen} />}
      {signingIn ? <Spinner label={SIGN_IN_WORDS.signingIn} /> : null}
      {providers.apple ? (
        <AppleSignInButton
          disabled={signingIn}
          onPress={() => props.onChoose("apple")}
        />
      ) : null}
      {providers.google ? (
        <GoogleSignInButton
          disabled={signingIn}
          onPress={() => props.onChoose("google")}
        />
      ) : (
        <Text textStyle="supporting" tone="secondary" align="center">
          {SIGN_IN_WORDS.googleUnavailable}
        </Text>
      )}
    </View>
  );
}
