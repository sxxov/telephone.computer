import type { SourceNetwork } from "@common/contracts/source";
import type { NativeStackNavigationOptions } from "expo-router";

/**
 * How the photo viewer's route is presented (NU-08): the whole screen over the
 * conversation, with the platform's own bar carrying the title, Close and
 * Share, and the page colour behind the photo (the root layout adds the
 * bar's iOS transparency, so the photo runs under it). It fades in rather
 * than sliding up, because the photo is the one the person just tapped. The
 * route holds it in one place; the screen only fills the bar.
 */
export const MEDIA_VIEWER: NativeStackNavigationOptions = {
  title: "Photo",
  presentation: "fullScreenModal",
  animation: "fade",
};

/**
 * The viewer of one photo, at `app/media/photo.tsx`. The route holds the
 * photo's media handle (a local name the connector minted, not the photo) and
 * the network whose open connection reads it, so none of the photo is in it.
 */
export function mediaViewerRoute(network: SourceNetwork, handle: string) {
  return { pathname: "/media/photo", params: { network, handle } };
}
