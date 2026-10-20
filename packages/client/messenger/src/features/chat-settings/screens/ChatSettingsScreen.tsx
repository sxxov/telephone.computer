import { useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { ConfirmHost } from "../../../ui/form/ConfirmHost";
import { FormScreen } from "../../../ui/form/FormScreen";
import { useSourceFeatures } from "../api";
import { LeaveSection } from "../components/LeaveSection";
import { MediaSection } from "../components/MediaSection";
import { MembersSection } from "../components/MembersSection";
import { HeaderBar } from "../components/HeaderBar";
import { MemoriesSection } from "../components/MemoriesSection";
import { PrivacySection } from "../components/PrivacySection";
import { ProfileSection, useHeaderActions } from "../components/ProfileSection";
import { SpaceSection } from "../components/SpaceSection";
import {
  AboutView,
  CaptionView,
  SettingsView,
} from "../components/SourceViews";
import { StarredSection } from "../components/StarredSection";
import { hasSettings } from "../source-features";
import { notOnThisPhone } from "../../../lib/copy";

/**
 * The chat's settings as one native form, in Google's Settings look on
 * Android (DR-08): each option the source's connector
 * reports shows, and nothing else (the group's description and settings, its
 * media, members, and Exit). Memories and Space each have a headed section,
 * and the chat's privacy settings and actions one of their own (C137). On iOS
 * Search and Open in app are the bar's buttons. The confirmations are one
 * native dialog beside the form, which its sections ask through context.
 */
function SettingsContent(props: r<{ target: ConversationTarget }>) {
  const { target } = props;
  const theme = useTheme();
  const chat = { chatKey: target.chatKey, network: target.connection.network };
  const features = useSourceFeatures(target);
  const actions = useHeaderActions(target);
  return (
    <ConfirmHost>
      {theme.platform === "ios" && <HeaderBar {...actions} />}
      <FormScreen grouped>
        <ProfileSection target={target} actions={actions} />
        {features.description !== undefined && (
          <AboutView description={features.description} />
        )}
        <MediaSection target={target} />
        <StarredSection target={target} />
        <MemoriesSection chat={chat} />
        <SpaceSection chat={chat} />
        <PrivacySection chat={chat} title={target.title} features={features} />
        {hasSettings(features) && <SettingsView features={features} />}
        <MembersSection target={target} />
        <LeaveSection
          features={features}
          network={chat.network}
          title={target.title}
        />
        <CaptionView network={chat.network} />
      </FormScreen>
    </ConfirmHost>
  );
}

function status(
  target: r<ConversationTarget> | null,
  opening: boolean,
): string {
  if (target === null)
    return opening ? "Opening connections…" : notOnThisPhone("chat");
  return "Open this chat from Chats.";
}

/**
 * Chat settings (`/chat-settings/[chatKey]`, ui.md 3.5): the chat's avatar,
 * name and source app, Search and Open in app, its memories, Space and
 * privacy, and the options its source app reports, as one native form below
 * the platform's own bar (its back button returns to the conversation). The
 * route sets the bar's title; the avatar block is the form's first row.
 */
export function ChatSettingsScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || target.unlisted)
    return (
      <View style={{ padding: theme.space.xl }}>
        <Text role="body" color="mutedForeground">
          {status(target, linked.status === "Opening connections")}
        </Text>
      </View>
    );
  return <SettingsContent target={target} />;
}
