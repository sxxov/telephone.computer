import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useReadModel } from "../../../native/context";
import { messageQuery } from "../../../native/queries";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { SelectableText } from "../components/SelectableText";
import { couldNotRead, notOnThisPhone } from "../../../lib/copy";

function Status(props: r<{ text: string }>) {
  const theme = useTheme();
  return (
    <View style={{ padding: theme.space.xl }}>
      <Text role="body" color="mutedForeground" center>
        {props.text}
      </Text>
    </View>
  );
}

function Words(props: r<{ target: ConversationTarget; messageId: string }>) {
  const readModel = useReadModel();
  const { target, messageId } = props;
  const message = useQuery(
    messageQuery(readModel, target.connection, target.chatKey, messageId),
  );
  if (message.isPending) return <Status text="Reading…" />;
  if (message.isError) return <Status text={couldNotRead("this message")} />;
  const event = message.data;
  if (event === null || event.removed || event.text.trim() === "")
    return <Status text="This message has no text on this phone." />;
  return <SelectableText text={event.text} sentAt={Date.parse(event.sentAt)} />;
}

/**
 * One message's words as selectable text (`/media/text`, the menu's Select):
 * the message is read on the phone by its id and shown in the platform's own
 * header and selectable text, so a part of it can be copied or shared.
 */
export function SelectTextScreen() {
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Select Text" }} />
      {target === null || typeof params.messageId !== "string" ? (
        <Status text={notOnThisPhone("message")} />
      ) : (
        <Words target={target} messageId={params.messageId} />
      )}
    </SafeAreaView>
  );
}
