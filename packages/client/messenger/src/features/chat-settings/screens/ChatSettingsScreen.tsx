import { useLocalSearchParams } from "expo-router";
import { notOnThisPhone } from "../../../lib/copy";
import { EmptyState, FormScreen } from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import {
  useConversationTarget,
  type ConversationTarget,
} from "../../conversation/api";
import { useSourceFeatures } from "../api";
import { LeaveSection } from "../components/LeaveSection";
import { MediaSection } from "../components/MediaSection";
import { MembersSection } from "../components/MembersSection";
import { MemoriesSection } from "../components/MemoriesSection";
import { PrivacyView } from "../components/PrivacyView";
import { SpaceSection } from "../components/SpaceSection";
import {
  AboutView,
  CaptionView,
  SettingsView,
} from "../components/SourceViews";
import { StarredSection } from "../components/StarredSection";
import { useChatProfile } from "../profile";
import { useSettingsReady } from "../ready";
import { hasSettings } from "../source-features";

/**
 * The chat's settings as one native form (ui.md 3.5): the chat's profile with
 * Search and Open in app under its photo on both platforms (§0 R-13), then
 * each option the source's connector reports, and nothing else (the group's
 * description and settings, its media, members, and Exit). Memories and Space
 * each have a headed section that ends in its action, Clear all memories and
 * Remove from Space (ui.md 3.5), and the source's privacy settings one of
 * their own (C137). Each confirmation is the app's dialog. The sections the
 * phone decides draw together with the profile in one frame; the Memories
 * count is the only server read, and it draws as a value still on its way.
 */
function SettingsContent(props: r<{ target: ConversationTarget }>) {
  const { target } = props;
  const chat = { chatKey: target.chatKey, network: target.connection.network };
  const features = useSourceFeatures(target);
  const profile = useChatProfile(target);
  const ready = useSettingsReady(target);
  // The page is on screen with the push, never a blank page waiting for the phone's reads (CHATSETTINGS-7): the profile,
  // which the chat list already holds, is drawn from the first frame, and Media, Starred, the source's settings, Members
  // and Leave follow together in one frame as soon as the phone's own reads have answered (milliseconds, at most the
  // first-paint budget), so no section arrives above another and moves it. Only what the server answers waits: the
  // Memories count in its value slot, the Space from the last-known cache. A page held back until its reads answered
  // slid in blank under the previous page's bar items and then popped in whole as the push landed.
  if (!ready) return <FormScreen profile={profile}>{null}</FormScreen>;
  return (
    <FormScreen profile={profile}>
      {features.description !== undefined && (
        <AboutView description={features.description} />
      )}
      <MediaSection target={target} />
      <StarredSection target={target} />
      <MemoriesSection chat={chat} title={target.title} />
      <SpaceSection chat={chat} />
      <PrivacyView features={features} />
      {hasSettings(features) && <SettingsView features={features} />}
      <MembersSection target={target} />
      <LeaveSection
        features={features}
        network={chat.network}
        title={target.title}
      />
      <CaptionView network={chat.network} />
    </FormScreen>
  );
}

/** Why there are no settings to show: the connections are opening, or the chat is not on this phone. */
function status(
  target: r<ConversationTarget> | null,
  opening: boolean,
): string {
  if (target === null)
    return opening ? "Opening connections…" : notOnThisPhone("chat");
  return "Open this chat from Chats.";
}

/**
 * Chat settings (`/chat-settings/[chatKey]`, ui.md 3.5) below the platform's
 * own bar (its back button returns to the conversation). The route sets the
 * bar's title; the profile is the form's first block.
 */
export function ChatSettingsScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || target.unlisted) {
    const opening = target === null && linked.status === "Opening connections";
    return (
      <EmptyState
        state={opening ? "loading" : "empty"}
        title={status(target, opening)}
      />
    );
  }
  return <SettingsContent target={target} />;
}
