import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { useReadModel } from "../../../native/context";
import { messageInfoQuery, profilesQuery } from "../../../native/queries";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { MessageInfoForm } from "../components/MessageInfoForm";
import { infoRefs, infoSections, type InfoSections } from "../message-info";
import { profilesBySender } from "../senders";
import { couldNotRead, notOnThisPhone } from "../../../lib/copy";

function Info(props: r<{ target: ConversationTarget; messageId: string }>) {
  const readModel = useReadModel();
  const { target, messageId } = props;
  const info = useQuery(
    messageInfoQuery(readModel, target.connection, target.chatKey, messageId),
  );
  const refs = info.data === undefined ? [] : infoRefs(info.data);
  const profiles = useQuery({
    ...profilesQuery(readModel, target.connection, refs),
    enabled: refs.length > 0,
  });
  if (info.isPending) return <Status text="Reading…" />;
  if (info.isError)
    return <Status text={couldNotRead("this message's info")} />;
  if (info.data.kind === "unavailable")
    return <Status text={notOnThisPhone("message")} />;
  if (!info.data.mine)
    return <Status text="Message info is for messages you sent." />;
  const sections: InfoSections = infoSections(
    info.data,
    profilesBySender(profiles.data ?? []),
    Date.now(),
  );
  const none = sections.read.length + sections.delivered.length === 0;
  if (none)
    return (
      <Status text="No one has read this message yet, as far as this chat app has said." />
    );
  return (
    <MessageInfoForm
      sections={[
        { title: "Read by", rows: sections.read, more: sections.readMore },
        {
          title: "Delivered to",
          rows: sections.delivered,
          more: sections.deliveredMore,
        },
      ]}
    />
  );
}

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

/**
 * One message's receipts (`/message-info`, M14): who has read it and who it
 * reached, as the chat app reported them, in the platform's own header and
 * form. Only the account's own messages have any.
 */
export function MessageInfoScreen() {
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
      <Stack.Screen options={{ title: "Message Info" }} />
      {target === null || typeof params.messageId !== "string" ? (
        <Status text={notOnThisPhone("message")} />
      ) : (
        <Info target={target} messageId={params.messageId} />
      )}
    </SafeAreaView>
  );
}
