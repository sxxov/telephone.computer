import { useRouter } from "expo-router";
import { networkLabel } from "../../chats/format";
import { useOpenSourceApp } from "../api";
import { chatSearchRoute, type ChatRoute } from "../../conversation/routes";
import { openStatusText } from "../open-app";
import { ActionsRow } from "./ActionsRow";

/** Search this chat, and open its source app. */
export function ActionsSection(props: r<{ chat: ChatRoute }>) {
  const router = useRouter();
  const { chat } = props;
  const open = useOpenSourceApp(chat.network);
  return (
    <ActionsRow
      onSearch={() => router.push(chatSearchRoute(chat))}
      openApp={{
        appName: networkLabel(chat.network),
        busy: open.isPending,
        onOpen: () => open.mutate(),
      }}
      status={openStatusText(chat.network, {
        status: open.status,
        data: open.data,
      })}
    />
  );
}
