import { MediaHandle } from "@common/contracts/native/media";
import { SourceNetwork } from "@common/contracts/source";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useBarButton } from "../../../ui/shell/BarButton";
import { useLinkedAccounts } from "../../connections/api";
import { useMediaImage } from "../api";
import { MediaViewer } from "../components/MediaViewer";
import { shareAttachment } from "../open-attachment";

/**
 * One photo, full screen (`/media/photo`, NU-08): read by its handle on this
 * phone's open connection for the network (the timeline already read it, so it
 * is usually ready at once), in the platform's own bar with Close and the
 * system share sheet. A route with a handle or network that is not valid shows
 * a photo that is not available.
 */
export function MediaViewerScreen() {
  const params = useLocalSearchParams<{ network: string; handle: string }>();
  const router = useRouter();
  const linked = useLinkedAccounts();
  const connection = SourceNetwork.allows(params.network)
    ? (linked.accounts.find(
        (account) => account.connection.network === params.network,
      )?.connection ?? null)
    : null;
  const image = useMediaImage(
    connection,
    MediaHandle.allows(params.handle) ? params.handle : null,
  );
  const close = useBarButton({
    label: "Close",
    icon: "close",
    onPress: () => router.back(),
  });
  const { state } = image;
  const share = useBarButton({
    label: "Share",
    icon: "share",
    onPress: () => {
      if (state.kind === "ready")
        void shareAttachment(state, { mediaName: null, mediaKind: "image" });
    },
  });
  return (
    <>
      <Stack.Toolbar placement="left">{close}</Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {state.kind === "ready" ? share : null}
      </Stack.Toolbar>
      <MediaViewer image={image} onClose={() => router.back()} />
    </>
  );
}
