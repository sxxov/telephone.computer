import { Avatar } from "../../../../ui/components/Avatar";
import { Icon } from "../../../../ui/components/Icon";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../groups/components/form/FormRow";
import { FormSection } from "../../../groups/components/form/FormSection";

/** What the top of Settings shows, by the state of the account. */
export type ProfileView =
  | {
      kind: "signed_in";
      /** The name the person goes by; null until they have given one. */
      name: string | null;
      /** "Signed in with Apple". */
      signedIn: string;
      /** The seed that keeps this account's avatar one colour. */
      seed: string;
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

function SignedIn(props: r<Extract<ProfileView, { kind: "signed_in" }>>) {
  return (
    <FormSection {...(props.signOutFailed ? { footer: SIGN_OUT_FAILED } : {})}>
      <FormRow
        title={props.name ?? "Your account"}
        subtitle={props.signedIn}
        leading={
          <Avatar
            name=""
            size={48}
            seed={props.seed}
            photo={<Icon name="person" size={24} color="mutedForeground" />}
          />
        }
      />
      <FormRow
        tone="destructive"
        title="Sign out"
        busy={props.signingOut}
        disabled={props.signingOut}
        leading={<IconTile icon="exit" tone="destructive" />}
        onPress={props.onSignOut}
      />
    </FormSection>
  );
}

/** The account's row or rows: who is signed in, or why nobody is. */
export function ProfileGroup(props: r<{ view: ProfileView }>) {
  const { view } = props;
  switch (view.kind) {
    case "signed_in":
      return <SignedIn {...view} />;
    case "checking":
      return (
        <FormSection>
          <FormRow title="Checking your account…" busy />
        </FormSection>
      );
    case "failed":
      return (
        <FormSection>
          <FormRow title="Could not load your account." />
          <FormRow
            tone="tint"
            title="Try again"
            leading={<IconTile icon="warning" tone="tint" />}
            onPress={view.onRetry}
          />
        </FormSection>
      );
    case "signed_out":
      return (
        <FormSection footer="Sign in to create Spaces and use reply suggestions.">
          <FormRow
            tone="tint"
            title="Sign in"
            leading={<IconTile icon="person" tone="tint" />}
            onPress={view.onSignIn}
          />
        </FormSection>
      );
    case "upgrade_required":
      return (
        <FormSection>
          <FormRow
            tone="tint"
            title="Update the app to use your account"
            chevron
            leading={<IconTile icon="warning" tone="tint" />}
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
