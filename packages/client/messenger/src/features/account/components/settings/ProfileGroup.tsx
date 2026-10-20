import { StyleSheet, View } from "react-native";
import { Avatar } from "../../../../ui/components/Avatar";
import { Icon } from "../../../../ui/components/Icon";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { useTheme } from "../../../../ui/theme/useTheme";
import { TRY_AGAIN, couldNotRead } from "../../../../lib/copy";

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

/**
 * The account's avatar, the size of the other rows' tiles so every title in
 * the list starts at the same edge: the name's initials on the neutral grey,
 * as the system's monograms are, or a person glyph centred in the circle until
 * there is a name.
 */
function ProfileAvatar(props: r<{ name: string | null; seed: string }>) {
  const theme = useTheme();
  const size = theme.size.iconTile;
  return (
    <Avatar
      name={props.name ?? ""}
      size={size}
      seed={props.seed}
      {...(props.name === null
        ? {
            photo: (
              <View style={styles.centred}>
                <Icon
                  name="person"
                  size={theme.size.iconTileGlyph}
                  color="mutedForeground"
                />
              </View>
            ),
          }
        : {})}
    />
  );
}

function SignedIn(props: r<Extract<ProfileView, { kind: "signed_in" }>>) {
  return (
    <FormSection {...(props.signOutFailed ? { footer: SIGN_OUT_FAILED } : {})}>
      <FormRow
        title={props.name ?? "Your account"}
        subtitle={props.signedIn}
        leading={<ProfileAvatar name={props.name} seed={props.seed} />}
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
          <FormRow title={couldNotRead("your account")} />
          <FormRow
            tone="tint"
            title={TRY_AGAIN}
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

const styles = StyleSheet.create({
  // Over the circle and centred in it: the empty initials' line no longer pushes the glyph down.
  centred: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
});
