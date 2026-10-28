import type { AuthProvider } from "@common/contracts/http/auth";
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, View } from "react-native";
import { AppleSignInButton } from "./native/AppleSignInButton";
import { GoogleSignInButton } from "./native/GoogleSignInButton";
import { tieWords } from "../../lib/tie";
import { LinkText } from "../controls/LinkText";
import { SpinnerView } from "../feedback/Spinner";
import { useLoaderVisible } from "../feedback/useLoaderVisible";
import { HIDDEN } from "../primitives/a11y";
import { Text } from "../primitives/Text";
import { MOTION_ROLES } from "../theme/motion";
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
 * The explainer line's slot while a sign-in runs (C146): the wait ("Signing in…", the spinner) is drawn in the place
 * of the terms line, cross-faded over it at the same height once the wait has lasted the loader's 300 ms, so no
 * row is ever inserted above the buttons and they never move under a finger (nor does a fit sheet resize). A page with
 * no terms line keeps the line's room, unseen, for the wait.
 */
function ExplainerSlot(props: r<{ signingIn: boolean; children: ReactNode }>) {
  const waiting = useLoaderVisible(props.signingIn);
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, {
      toValue: waiting ? 1 : 0,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    }).start();
  }, [waiting, fade]);
  const wait = props.signingIn ? (
    <Animated.View
      pointerEvents="none"
      style={[
        { opacity: fade, justifyContent: "center" },
        { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
      ]}
    >
      <SpinnerView label={SIGN_IN_WORDS.signingIn} />
    </Animated.View>
  ) : null;
  return (
    <View>
      {props.children === null ? (
        // No terms line on this page: the wait's line is held, unseen (clear, not only hidden from the screen reader), so the buttons never move when it comes.
        <View {...HIDDEN} style={{ opacity: 0 }}>
          <Text textStyle="supporting" tone="secondary">
            {SIGN_IN_WORDS.signingIn}
          </Text>
        </View>
      ) : (
        <Animated.View
          style={{
            opacity: fade.interpolate({
              inputRange: [0, 1],
              outputRange: [1, 0],
            }),
          }}
        >
          {props.children}
        </Animated.View>
      )}
      {wait}
    </View>
  );
}

/**
 * The sign-in buttons, one block wherever the app asks someone to sign in
 * (the welcome page and the sign-in sheet, DC-29): the terms line when the
 * page has one, with the wait while a sign-in runs in its place (`ExplainerSlot`), then "Continue with Apple"
 * where the phone has it and "Continue with Google", each in its provider's
 * own artwork (C137), or a line that this build has no Google. Both cover
 * new and returning people (C126); no email or password is asked.
 */
export function SignInProviders(props: r<SignInProvidersProps>) {
  const theme = useTheme();
  const { providers, signingIn } = props;
  return (
    <View style={{ gap: theme.layout.item }}>
      <ExplainerSlot signingIn={signingIn}>
        {props.legal === undefined ? null : (
          <Terms onOpen={props.legal.onOpen} />
        )}
      </ExplainerSlot>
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
