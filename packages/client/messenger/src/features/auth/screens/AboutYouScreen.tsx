import { useRouter } from "expo-router";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormPlain } from "../../../ui/form/FormPlain";
import { FormSection } from "../../../ui/form/FormSection";
import { FormTextField } from "../../../ui/form/FormTextField";
import { profileErrorText } from "../../account/profile";
import { useSaveProfileName } from "../../account/api";
import { usePickProfilePhoto, useProfileDraft } from "../api";
import { FirstRunFormIntro } from "../components/FirstRunIntro";
import { ProfilePhoto } from "../components/ProfilePhoto";
import { pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/**
 * FTUE03, "About You": the name, filled in from the provider when it gave
 * one, and an optional photo (the generated initials with a (+) button on
 * their corner, C137), in a native form. Continue saves the name to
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
      actions={{
        primary: {
          // The save is the button's own wait: the form keeps its shape.
          label: save.isPending ? "Saving…" : "Continue",
          disabled: !named || save.isPending,
          onPress: proceed,
        },
      }}
      form={
        <>
          <FirstRunFormIntro
            subtitle={
              draft.source === null
                ? "Add your name and, if you like, a photo."
                : `We filled in your name from ${draft.source}. Add a photo if you like.`
            }
          />
          <FormPlain>
            <ProfilePhoto
              name={draft.name}
              photoUri={draft.photoUri}
              picking={pick.isPending}
              onPick={() => pick.mutate()}
            />
          </FormPlain>
          <FormSection
            fields
            footer="Your name is shown to people you invite to a Space."
          >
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
        </>
      }
    />
  );
}
