import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { couldNotRead, notOnThisPhone, TRY_AGAIN } from "../../../lib";
import { useReadModel } from "../../../native/context";
import { messageInfoQuery, profilesQuery } from "../../../native/queries";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { MessageInfoForm } from "../components/MessageInfoForm";
import { ScreenStatus } from "../components/ScreenStatus";
import { infoRefs, infoSections, type InfoSections } from "../message-info";
import { profilesBySender } from "../senders";

const TITLE = "Message Info";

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
  if (info.isPending)
    return (
      <ScreenStatus
        title={TITLE}
        status={{ state: "loading", title: "Reading…" }}
      />
    );
  if (info.isError)
    return (
      <ScreenStatus
        title={TITLE}
        status={{
          state: "failed",
          title: couldNotRead("this message's info"),
          action: { label: TRY_AGAIN, onPress: () => void info.refetch() },
        }}
      />
    );
  if (info.data.kind === "unavailable")
    return (
      <ScreenStatus
        title={TITLE}
        status={{ title: notOnThisPhone("message") }}
      />
    );
  if (!info.data.mine)
    return (
      <ScreenStatus
        title={TITLE}
        status={{ title: "Message info is for messages you sent." }}
      />
    );
  const sections: InfoSections = infoSections(
    info.data,
    profilesBySender(profiles.data ?? []),
    Date.now(),
  );
  if (sections.read.length + sections.delivered.length === 0)
    return (
      <ScreenStatus
        title={TITLE}
        status={{
          title:
            "No one has read this message yet, as far as this chat app has said.",
        }}
      />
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

/**
 * One message's receipts (`/message-info`, M14): who has read it and who it
 * reached, as the chat app reported them, in the kit's form. Only the
 * account's own messages have any.
 */
export function MessageInfoScreen() {
  const params = useLocalSearchParams<{
    chatKey: string;
    network: string;
    messageId: string;
  }>();
  const linked = useLinkedAccounts();
  const target = useConversationTarget(params, linked.accounts);
  if (target === null || typeof params.messageId !== "string")
    return (
      <ScreenStatus
        title={TITLE}
        status={{ title: notOnThisPhone("message") }}
      />
    );
  return <Info target={target} messageId={params.messageId} />;
}
