import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { KeyboardAvoidingView, View } from "react-native";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLocalStores } from "../../../db/stores";
import { useLinkedAccounts } from "../../connections/api";
import { useGroupView } from "../../groups/hooks/useGroupView";
import { useMediaImage, type MediaImage } from "../../media/api";
import { useNotificationFocus } from "../../push/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { Conversation } from "../components/Conversation";
import {
  ConversationHeader,
  type ChatTitle,
} from "../components/ConversationHeader";
import { chatSearchRoute, chatSettingsRoute } from "../routes";

function status(
  target: r<ConversationTarget> | null,
  opening: boolean,
  draftsFailed: boolean,
): string {
  if (target === null)
    return opening ? "Opening connections…" : "This chat is not on this phone.";
  if (target.unlisted) return "Open this chat from Chats.";
  return draftsFailed
    ? "Drafts could not be opened on this device."
    : "Opening chat…";
}

/** The header's title: the chat's name and network, and its avatar's photo. */
function titleOf(target: r<ConversationTarget>, image: MediaImage): ChatTitle {
  return {
    title: target.title,
    network: target.connection.network,
    memberCount: target.memberCount,
    seed: target.chatKey,
    image,
  };
}

/** The header: back, the title that opens settings, and search in this chat. */
function Header(props: r<{ target: ConversationTarget | null }>) {
  const router = useRouter();
  const { target } = props;
  const image = useMediaImage(
    target?.connection ?? null,
    target?.avatar ?? null,
  );
  const chat =
    target === null
      ? null
      : { chatKey: target.chatKey, network: target.connection.network };
  return (
    <ConversationHeader
      chat={target === null ? null : titleOf(target, image)}
      onBack={() => router.back()}
      onOpenSettings={() => {
        if (chat !== null) router.push(chatSettingsRoute(chat));
      }}
      onSearch={() => {
        if (chat !== null) router.push(chatSearchRoute(chat));
      }}
    />
  );
}

/**
 * One chat's timeline and composer, opened from the chat list or a search. The
 * header floats over the timeline on iOS and is the top app bar on Android,
 * which keeps its own row; the screen draws it, so the stack shows none.
 */
export function ConversationScreen() {
  const params = useLocalSearchParams<{ chatKey: string; network: string }>();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const stores = useLocalStores();
  const target = useConversationTarget(params, linked.accounts);
  const chat = target?.chat ?? null;
  // This chat gets no notification while it is on screen (M4b).
  useNotificationFocus(target?.chatKey ?? null);
  // A paid group's view binds suggestions and the wand to that group.
  const view = useGroupView();
  const ios = theme.platform === "ios";
  const header = <Header target={target} />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      <Stack.Screen options={{ headerShown: false }} />
      {!ios && header}
      {/* The composer stays above the keyboard: the view pads its bottom by the
          keyboard's overlap. Android draws edge to edge, so there too the window
          keeps its size. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {target === null || chat === null || stores.data === undefined ? (
          <View style={{ padding: theme.space.xl, paddingTop: 128 }}>
            <Text role="body" color="labelSecondary">
              {status(
                target,
                linked.status === "Opening connections",
                stores.isError,
              )}
            </Text>
          </View>
        ) : (
          <Conversation
            account={chat.account}
            chat={chat.ref}
            chatKey={target.chatKey}
            drafts={stores.data.drafts}
            groupId={view.kind === "paid" ? view.groupId : null}
            group={target.group}
          />
        )}
      </KeyboardAvoidingView>
      {ios && header}
    </View>
  );
}
