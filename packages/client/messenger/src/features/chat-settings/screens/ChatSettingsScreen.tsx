import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../../../ui/components/Text";
import { ScreenHeader, useHeaderInset } from "../../../ui/shell/ScreenHeader";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { useMediaImage } from "../../media/api";
import { useSourceFeatures } from "../api";
import { ActionsSection } from "../components/ActionsSection";
import { MediaSection } from "../components/MediaSection";
import { MembersSection } from "../components/MembersSection";
import { MemoriesSection } from "../components/MemoriesSection";
import { ProfileHeader } from "../components/ProfileHeader";
import { SourceCaption } from "../components/SourceCaption";
import { SourceSection } from "../components/SourceSection";
import { StarredSection } from "../components/StarredSection";
import { SpaceSection } from "../components/SpaceSection";

function SettingsContent(props: r<{ target: ConversationTarget }>) {
  const { target } = props;
  const image = useMediaImage(target.connection, target.avatar);
  const chat = { chatKey: target.chatKey, network: target.connection.network };
  const features = useSourceFeatures(target);
  return (
    <>
      <ProfileHeader
        title={target.title}
        network={chat.network}
        seed={target.chatKey}
        image={image}
        memberCount={target.memberCount}
      />
      <ActionsSection chat={chat} />
      {/* Each option the source's connector reports shows, and nothing else:
          the group's description and settings, its media, members, and Exit. */}
      <SourceSection
        features={features}
        network={chat.network}
        title={target.title}
      >
        <MediaSection target={target} />
        <StarredSection target={target} />
        <MemoriesSection chat={chat} title={target.title} />
        <SpaceSection chat={chat} />
        <MembersSection target={target} />
      </SourceSection>
      <SourceCaption network={chat.network} />
    </>
  );
}

function status(
  target: r<ConversationTarget> | null,
  opening: boolean,
): string {
  if (target === null)
    return opening ? "Opening connections…" : "This chat is not on this phone.";
  return "Open this chat from Chats.";
}

/**
 * Chat settings (`/chat-settings/[chatKey]`, ui.md 3.5): the chat's avatar,
 * name and source app, Search and Open in app, its memories and Space, and the
 * options its source app reports, as grouped lists. The glass back button
 * floats over the list on iOS; Android has a top app bar.
 */
export function ChatSettingsScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const top = useHeaderInset();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  const ios = theme.platform === "ios";
  const header = (
    <ScreenHeader
      {...(ios ? {} : { title: "Chat Settings" })}
      leading={{
        label: "Back to chat",
        icon: "back",
        onPress: () =>
          router.canGoBack()
            ? router.back()
            : router.replace({
                pathname: "/chats/[chatKey]",
                params: { chatKey: params.chatKey, network: params.network },
              }),
      }}
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      {!ios && header}
      <ScrollView
        contentContainerStyle={{
          paddingTop: ios ? top : theme.space.lg,
          paddingHorizontal: theme.space.lg,
          paddingBottom: insets.bottom + theme.space.xxxl,
        }}
      >
        {target === null || target.unlisted ? (
          <Text role="body" color="labelSecondary">
            {status(target, linked.status === "Opening connections")}
          </Text>
        ) : (
          <SettingsContent target={target} />
        )}
      </ScrollView>
      {ios && header}
    </View>
  );
}
