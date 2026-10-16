import { useRouter } from "expo-router";
import { View } from "react-native";
import { Avatar } from "../../../ui/components/Avatar";
import { FieldRow } from "../../../ui/components/FieldRow";
import { GlassIconButton } from "../../../ui/components/GlassIconButton";
import { ListGroup } from "../../../ui/components/ListGroup";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { usePickProfilePhoto, useProfileDraft } from "../api";
import { pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/** The photo is the person's own file on this phone: nothing to reload when it draws. */
const NOTHING = () => undefined;

/** The photo circle's diameter. */
const PHOTO = 96;

/**
 * FTUE03, "About You": the name, filled in from the provider when it gave
 * one, and an optional photo. Neither is saved anywhere yet (see profile.ts).
 */
export function AboutYouScreen() {
  const router = useRouter();
  const theme = useTheme();
  const draft = useProfileDraft();
  const pick = usePickProfilePhoto();
  const named = draft.name.trim() !== "";
  return (
    <FirstRunPage
      title="About You"
      subtitle={
        draft.source === null
          ? "Add your name and, if you like, a photo."
          : `We filled in your name from ${draft.source}. Add a photo if you like.`
      }
      {...(router.canGoBack() ? { onBack: () => router.back() } : {})}
      actions={{
        primary: {
          label: "Continue",
          disabled: !named,
          onPress: () => router.push(pathAfter("about-you")),
        },
      }}
    >
      <View style={{ alignItems: "center", gap: theme.space.sm }}>
        <View style={{ width: PHOTO, height: PHOTO }}>
          <Avatar
            name={draft.name}
            size={PHOTO}
            {...(draft.photoUri === null
              ? {}
              : {
                  image: {
                    uri: draft.photoUri,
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
            disabled={pick.isPending}
            onPress={() => pick.mutate()}
            layout={{ position: "absolute", right: -4, bottom: -4 }}
          />
        </View>
        <Text role="caption" color="labelSecondary">
          Profile photo · optional
        </Text>
      </View>
      <View style={{ marginTop: theme.space.xxl }}>
        <ListGroup footer="Your name is shown to people you invite to a Space.">
          <FieldRow
            label="Name"
            kind="name"
            placeholder="Your name"
            value={draft.name}
            maxLength={AUTH_NAME_MAX_LENGTH}
            onChangeText={(name: string) => profileDraft.setName(name)}
            {...(named
              ? { onSubmit: () => router.push(pathAfter("about-you")) }
              : {})}
          />
        </ListGroup>
      </View>
    </FirstRunPage>
  );
}
