import { useRouter } from "expo-router";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { Avatar } from "../../../ui/components/Avatar";
import { FieldRow } from "../../../ui/components/FieldRow";
import { GlassIconButton } from "../../../ui/components/GlassIconButton";
import { ListGroup } from "../../../ui/components/ListGroup";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { profileErrorText } from "../../account/profile";
import { useSaveProfileName } from "../../account/api";
import { usePickProfilePhoto, useProfileDraft } from "../api";
import { pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/** The photo is the person's own file on this phone: nothing to reload when it draws. */
const NOTHING = () => undefined;

/** The photo circle's diameter. */
const PHOTO = 96;

/** The optional photo: a circle with a camera button, and what it is. */
function ProfilePhoto(
  props: r<{
    name: string;
    photoUri: string | null;
    busy: boolean;
    onPick: () => void;
  }>,
) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", gap: theme.space.sm }}>
      <View style={{ width: PHOTO, height: PHOTO }}>
        <Avatar
          name={props.name}
          size={PHOTO}
          {...(props.photoUri === null
            ? {}
            : {
                image: {
                  uri: props.photoUri,
                  attempt: 0,
                  onLoad: NOTHING,
                  onError: NOTHING,
                },
              })}
        />
        <GlassIconButton
          icon="camera"
          size="small"
          label="Add a profile photo (optional)"
          disabled={props.busy}
          onPress={props.onPick}
          layout={{ position: "absolute", right: -4, bottom: -4 }}
        />
      </View>
      <Text role="caption" color="mutedForeground">
        Profile photo · optional
      </Text>
    </View>
  );
}

/**
 * FTUE03, "About You": the name, filled in from the provider when it gave
 * one, and an optional photo. Continue saves the name to the account, which
 * shows it to the people the person invites; the photo stays on this phone
 * for now (see profile.ts).
 */
export function AboutYouScreen() {
  const router = useRouter();
  const theme = useTheme();
  const draft = useProfileDraft();
  const pick = usePickProfilePhoto();
  const save = useSaveProfileName();
  const named = draft.name.trim() !== "";
  const proceed = () =>
    save.mutate(draft.name, {
      onSuccess: () => router.push(pathAfter("about-you")),
    });
  return (
    <FirstRunPage
      title="About You"
      subtitle={
        draft.source === null
          ? "Add your name and, if you like, a photo."
          : `We filled in your name from ${draft.source}. Add a photo if you like.`
      }
      actions={{
        primary: {
          label: "Continue",
          disabled: !named || save.isPending,
          onPress: proceed,
        },
      }}
    >
      <ProfilePhoto
        name={draft.name}
        photoUri={draft.photoUri}
        busy={pick.isPending}
        onPick={() => pick.mutate()}
      />
      <View style={{ marginTop: theme.space.xxl }}>
        <ListGroup
          footer={
            save.isError
              ? profileErrorText(save.error)
              : "Your name is shown to people you invite to a Space."
          }
        >
          <FieldRow
            label="Name"
            kind="name"
            placeholder="Your name"
            value={draft.name}
            maxLength={AUTH_NAME_MAX_LENGTH}
            onChangeText={(name: string) => profileDraft.setName(name)}
            {...(named && !save.isPending ? { onSubmit: proceed } : {})}
          />
        </ListGroup>
      </View>
      {save.isPending && (
        <ActivityLabel
          label="Saving your name…"
          role="caption"
          layout={{ marginTop: theme.space.lg }}
        />
      )}
    </FirstRunPage>
  );
}
