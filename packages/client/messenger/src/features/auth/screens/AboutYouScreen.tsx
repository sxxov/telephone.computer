import { useRouter } from "expo-router";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { FlowPage, FormSection, TextField } from "../../../ui";
import { profileErrorText } from "../../account/profile";
import { useSaveProfileName } from "../../account/api";
import { usePickProfilePhoto, useProfileDraft } from "../api";
import { ProfilePhoto } from "../components/ProfilePhoto";
import { pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/**
 * FTUE03, "About You": the name, filled in from the provider when it gave
 * one, and an optional photo (the generated initials with a (+) on their
 * corner, C137), over the name's field in a native form. Continue saves the
 * name to the account, which shows it to the people the person invites; the
 * photo stays on this phone for now (see profile.ts).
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
    <FlowPage
      title="About You"
      subtitle={
        draft.source === null
          ? "Add your name and, if you like, a photo."
          : `We filled in your name from ${draft.source}. Add a photo if you like.`
      }
      form
      lead={
        <ProfilePhoto
          name={draft.name}
          photoUri={draft.photoUri}
          picking={pick.isPending}
          onPick={() => pick.mutate()}
        />
      }
      action={{
        primary: {
          // The save is the button's own wait: the form keeps its shape.
          label: "Continue",
          busy: save.isPending,
          disabled: !named || save.isPending,
          onPress: proceed,
        },
      }}
    >
      <FormSection
        fields
        footer="Your name is shown to people you invite to a Space."
      >
        <TextField
          label="Name"
          kind="name"
          value={draft.name}
          maxLength={AUTH_NAME_MAX_LENGTH}
          onChange={(name: string) => profileDraft.setName(name)}
          {...(save.isError ? { error: profileErrorText(save.error) } : {})}
          {...(named && !save.isPending ? { onSubmit: proceed } : {})}
        />
      </FormSection>
    </FlowPage>
  );
}
