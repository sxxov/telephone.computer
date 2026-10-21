import { useRouter } from "expo-router";
import { networkLabel } from "../../lib/network";
import { snackbar, type ProfileHeaderProps } from "../../ui";
import type { ConversationTarget } from "../conversation/api";
import { chatSearchRoute } from "../conversation/routes";
import { useMediaImage } from "../media/api";
import { useOpenSourceApp } from "./api";
import { openStatusText } from "./open-app";
import { detailText } from "./text";

/** What Open in app does: opens the source app; a failure is said in the snackbar, which a screen reader hears. */
function useOpenApp(target: r<ConversationTarget>) {
  const network = target.connection.network;
  const open = useOpenSourceApp(network);
  const tell = (state: Parameters<typeof openStatusText>[1]) => {
    const text = openStatusText(network, state);
    if (text !== null) snackbar.notify(text);
  };
  return {
    busy: open.isPending,
    onOpen: () =>
      open.mutate(undefined, {
        onSuccess: (opened: boolean) =>
          tell({ status: "success", data: opened }),
        onError: () => tell({ status: "error", data: undefined }),
      }),
  };
}

/**
 * The top of chat settings (ui.md 3.5, §0 R-13): the chat's photo (a group's
 * in the group's shape on Android, read again once if it fails to draw) with
 * its source app's badge at the corner (R3-39: no badge beside the subtitle), its
 * name, its member count (or its app's name), and Search and Open in app as
 * the tiles under it, on both platforms (R3-36). Open in app waits while the
 * app opens; Mute waits for a mute state per chat (card M13).
 */
export function useChatProfile(
  target: r<ConversationTarget>,
): ProfileHeaderProps {
  const router = useRouter();
  const network = target.connection.network;
  const image = useMediaImage(target.connection, target.avatar);
  const open = useOpenApp(target);
  return {
    name: target.title,
    subtitle: detailText(network, target.memberCount),
    seed: target.chatKey,
    badge: network,
    kind: target.group === true ? "group" : "person",
    ...(image.uri === null
      ? {}
      : { photo: image.uri, onPhotoError: image.onError }),
    actions: [
      {
        key: "search",
        label: "Search",
        icon: "search",
        onPress: () =>
          router.push(chatSearchRoute({ chatKey: target.chatKey, network })),
      },
      {
        key: "open",
        label: "Open in app",
        icon: "openInApp",
        accessibilityLabel: `Open ${networkLabel(network)}`,
        disabled: open.busy,
        onPress: open.onOpen,
      },
    ],
  };
}
