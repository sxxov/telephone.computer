import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { couldNotRead, notOnThisPhone, TRY_AGAIN } from "../../../lib";
import { useReadModel } from "../../../native/context";
import { messageQuery } from "../../../native/queries";
import { ListScreen } from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import { useConversationTarget, type ConversationTarget } from "../api";
import { eventInHand } from "../in-hand";
import { ScreenStatus } from "../components/ScreenStatus";
import { SelectableText } from "../components/SelectableText";

const TITLE = "Select Text";

/** The words, alone on the page: the page scrolls them, in the page's margins. */
function Words(props: r<{ text: string; sentAt: number }>) {
  return (
    <ListScreen
      header={{ title: TITLE, display: "inline" }}
      surface="page"
      items={[props]}
      keyOf={() => "words"}
      renderItem={(words: r<{ text: string; sentAt: number }>) => (
        <SelectableText text={words.text} sentAt={words.sentAt} />
      )}
    />
  );
}

function Message(props: r<{ target: ConversationTarget; messageId: string }>) {
  const readModel = useReadModel();
  const { target, messageId } = props;
  const cache = useQueryClient();
  // The words are on screen one tap earlier: the page draws them at once, and the read confirms them (C146).
  const known = eventInHand(cache, target, messageId);
  const message = useQuery({
    ...messageQuery(readModel, target.connection, target.chatKey, messageId),
    ...(known === null ? {} : { placeholderData: known }),
  });
  if (message.isPending)
    return (
      <ScreenStatus
        title={TITLE}
        status={{ state: "loading", title: "Reading…" }}
      />
    );
  if (message.isError)
    return (
      <ScreenStatus
        title={TITLE}
        status={{
          state: "failed",
          title: couldNotRead("this message"),
          action: { label: TRY_AGAIN, onPress: () => void message.refetch() },
        }}
      />
    );
  const event = message.data;
  if (event === null || event.removed || event.text.trim() === "")
    return (
      <ScreenStatus
        title={TITLE}
        status={{ title: "This message has no text on this phone." }}
      />
    );
  return <Words text={event.text} sentAt={Date.parse(event.sentAt)} />;
}

/**
 * One message's words as selectable text (`/media/text`, the menu's Select):
 * the message is read on the phone by its id and shown on the kit's page
 * under the bar, so a part of it can be copied or shared.
 */
export function SelectTextScreen() {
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
  return <Message target={target} messageId={params.messageId} />;
}
