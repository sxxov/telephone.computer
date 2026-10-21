import type { AuthProvider } from "@common/contracts/http/auth";
import { SignInProviders, Stack, Text } from "../../../../ui";

type SignInSheetProps = {
  /** Which providers this build can sign in with. */
  providers: { apple: boolean; google: boolean };
  /** A sign-in is under way: the buttons wait and the wait is shown. */
  signingIn: boolean;
  onChoose: (provider: AuthProvider) => void;
};

/**
 * The body of the sign-in sheet: why to sign in, and the kit's sign-in
 * buttons (DC-29), the same block as the welcome page's. It is not the first
 * run: nothing here asks for a name or links an app.
 */
export function SignInSheet(props: r<SignInSheetProps>) {
  return (
    <Stack gap="item" padding="screenMargin">
      <Text textStyle="supporting" tone="secondary">
        Sign in to create Spaces and use reply suggestions.
      </Text>
      <SignInProviders
        providers={props.providers}
        signingIn={props.signingIn}
        onChoose={props.onChoose}
      />
    </Stack>
  );
}
