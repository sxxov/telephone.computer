import { ArkErrors } from "arktype";
import { PairingGuideChange } from "@common/contracts/native/pairing";
import { parseResponse } from "@common/contracts/parse-response";
import { isUnsupported, parseJson } from "./call";

/** What the guide window's events need of the Expo module. */
interface PairingGuideNative {
  addListener(
    event: "onPairingGuideChange",
    listener: r<(event: r<{ change: unknown }>) => void>,
  ): { remove(): void };
}

/**
 * Delivers each valid state of the pairing guide window (Android's
 * `onPairingGuideChange`, sent when Back or Next moves the slideshow or the
 * window closes); an invalid payload is dropped. iOS has no guide window and
 * never sends it.
 */
export function subscribePairingGuideChange(
  native: PairingGuideNative,
  listener: r<(change: r<PairingGuideChange>) => void>,
): { remove(): void } {
  return native.addListener("onPairingGuideChange", (event) => {
    const change = parseResponse(PairingGuideChange, parseJson(event.change));
    if (!(change instanceof ArkErrors) && !isUnsupported(change))
      listener(change);
  });
}
