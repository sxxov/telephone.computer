import { Avatar } from "../../../../ui/components/Avatar";
import { Icon } from "../../../../ui/components/Icon";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";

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
    <ListGroup
      inset="icon"
      {...(props.signOutFailed ? { footer: SIGN_OUT_FAILED } : {})}
    >
      <ListRow
        prominent
        title={props.name ?? "Your account"}
        subtitle={props.signedIn}
        leading={
          <Avatar
            name=""
            size={52}
            seed={props.seed}
            photo={<Icon name="person" size={26} color="labelSecondary" />}
          />
        }
      />
      <ListRow
        tinted
        title="Sign out"
        disabled={props.signingOut}
        leading={<IconTile icon="exit" tone="tint" />}
        onPress={props.onSignOut}
      />
    </ListGroup>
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
        <ListGroup inset="icon">
          <ListRow title="Checking your account…" />
        </ListGroup>
      );
    case "failed":
      return (
        <ListGroup inset="icon">
          <ListRow title="Could not load your account." />
          <ListRow
            tinted
            title="Try again"
            leading={<IconTile icon="warning" tone="tint" />}
            onPress={view.onRetry}
          />
        </ListGroup>
      );
    case "signed_out":
      return (
        <ListGroup
          inset="icon"
          footer="Sign in to create Spaces and use reply suggestions."
        >
          <ListRow
            tinted
            title="Sign in"
            chevron
            leading={<IconTile icon="person" tone="tint" />}
            onPress={view.onSignIn}
          />
        </ListGroup>
      );
    case "upgrade_required":
      return (
        <ListGroup inset="icon">
          <ListRow
            tinted
            title="Update the app to use your account"
            chevron
            leading={<IconTile icon="warning" tone="tint" />}
            onPress={view.onUpdate}
          />
        </ListGroup>
      );
    case "unconfigured":
      return (
        <ListGroup inset="icon">
          <ListRow title="Account features are not set up in this build." />
        </ListGroup>
      );
  }
}
