import { TRY_AGAIN, couldNotRead } from "../../../../lib/copy";
import { FormRow, FormSection, useSignOutLook } from "../../../../ui";

/** What the account's rows show under the profile, by the state of the account. */
export type ProfileView =
  | {
      kind: "signed_in";
      signingOut: boolean;
      /** A sign-out the API did not answer; this phone is signed out anyway. */
      signOutFailed: boolean;
      onSignOut: () => void;
    }
  | { kind: "checking" }
  | { kind: "failed"; onRetry: () => void }
  | { kind: "signed_out"; onSignIn: () => void }
  | { kind: "upgrade_required"; onUpdate: () => void }
  | { kind: "unconfigured" };

const SIGN_OUT_FAILED =
  "Could not reach the account service; this phone is signed out.";

/**
 * The account's rows under the profile (whose avatar, name and provider are
 * the form's `profile`): Sign out, which asks first; or, while nobody is
 * signed in, why, and the way to sign in, try again or update the app.
 */
export function AccountGroup(props: r<{ view: ProfileView }>) {
  const { view } = props;
  const signOut = useSignOutLook();
  switch (view.kind) {
    case "signed_in":
      return (
        <FormSection
          {...(view.signOutFailed ? { footer: SIGN_OUT_FAILED } : {})}
        >
          <FormRow
            tone={signOut.tone}
            title="Sign out"
            busy={view.signingOut}
            disabled={view.signingOut}
            leading={{ kind: "tile", icon: "exit", tone: signOut.tile }}
            onPress={view.onSignOut}
          />
        </FormSection>
      );
    case "checking":
      return (
        <FormSection>
          <FormRow title="Checking your account…" busy />
        </FormSection>
      );
    case "failed":
      return (
        <FormSection>
          <FormRow title={couldNotRead("your account")} />
          <FormRow
            title={TRY_AGAIN}
            leading={{ kind: "tile", icon: "warning" }}
            onPress={view.onRetry}
          />
        </FormSection>
      );
    case "signed_out":
      return (
        <FormSection footer="Sign in to create Spaces and use reply suggestions.">
          <FormRow
            title="Sign in"
            leading={{ kind: "tile", icon: "person" }}
            trailing={{ kind: "chevron" }}
            onPress={view.onSignIn}
          />
        </FormSection>
      );
    case "upgrade_required":
      return (
        <FormSection>
          <FormRow
            title="Update the app to use your account"
            leading={{ kind: "tile", icon: "warning" }}
            trailing={{ kind: "chevron" }}
            onPress={view.onUpdate}
          />
        </FormSection>
      );
    case "unconfigured":
      return (
        <FormSection>
          <FormRow title="Account features are not set up in this build." />
        </FormSection>
      );
  }
}
