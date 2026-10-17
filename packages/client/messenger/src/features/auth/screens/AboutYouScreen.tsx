import { useRouter } from "expo-router";
import { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { FormPlain } from "../../groups/components/form/FormPlain";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { FormTextField } from "../../groups/components/form/FormTextField";
import { profileErrorText } from "../../account/profile";
import { useSaveProfileName } from "../../account/api";
import { usePickProfilePhoto, useProfileDraft } from "../api";
import { pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/** The photo is the person's own file on this phone: nothing to reload when it draws. */
const NOTHING = () => undefined;

/** The photo circle's diameter. */
const PHOTO = 96;

/** The optional photo as a circle at the top of the form: the picture, or the name's initials. */
function ProfilePhoto(props: r<{ name: string; photoUri: string | null }>) {
  return (
    <View style={{ alignItems: "center" }}>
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
    </View>
  );
}

/**
 * FTUE03, "About You": the name, filled in from the provider when it gave
 * one, and an optional photo, in a native form. Continue saves the name to
 * the account, which shows it to the people the person invites; the photo
 * stays on this phone for now (see profile.ts).
 */
export function AboutYouScreen() {
  const router = useRouter();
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
      form={
        <>
          <FormPlain>
            <ProfilePhoto name={draft.name} photoUri={draft.photoUri} />
          </FormPlain>
          <FormSection>
            <FormRow
              tone="tint"
              title={
                draft.photoUri === null
                  ? "Add a profile photo"
                  : "Change profile photo"
              }
              subtitle="Optional"
              accessibilityLabel="Add a profile photo (optional)"
              busy={pick.isPending}
              disabled={pick.isPending}
              onPress={() => pick.mutate()}
            />
          </FormSection>
          <FormSection footer="Your name is shown to people you invite to a Space.">
            <FormTextField
              label="Name"
              kind="name"
              placeholder="Your name"
              value={draft.name}
              maxLength={AUTH_NAME_MAX_LENGTH}
              onChange={(name: string) => profileDraft.setName(name)}
              error={save.isError}
              {...(save.isError
                ? { supporting: profileErrorText(save.error) }
                : {})}
              {...(named && !save.isPending ? { onSubmit: proceed } : {})}
            />
          </FormSection>
          {save.isPending && (
            <FormSection>
              <FormRow title="Saving your name…" busy />
            </FormSection>
          )}
        </>
      }
    />
  );
}
