import { MediaHandle } from "@common/contracts/native/media";
import { SourceNetwork } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { MediaViewer, useBarActions } from "../../../ui";
import { useLinkedAccounts } from "../../connections/api";
import { useMediaImage } from "../api";
import { photoFailure } from "../labels";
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
  const { state } = image;
  const failure = photoFailure(image);
  const bar = useBarActions({
    close: () => router.back(),
    trailing:
      state.kind === "ready"
        ? [
            {
              label: "Share",
              icon: "share",
              onPress: () =>
                void shareAttachment(state, {
                  mediaName: null,
                  mediaKind: "image",
                }),
            },
          ]
        : [],
  });
  return (
    <>
      {bar}
      <MediaViewer
        uri={image.uri}
        version={image.attempt}
        accessibilityLabel="Photo"
        loadingLabel="Loading photo…"
        onLoad={image.onLoad}
        onError={image.onError}
        onClose={() => router.back()}
        {...(failure === undefined ? {} : { failure })}
      />
    </>
  );
}
