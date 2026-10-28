import { InlineSnackbar } from "../../index";
import { NOTHING, Note, Variant, Variants } from "../Demo";

/**
 * The notice for something that holds (T17, UL-75): the snackbar that stands in the page's flow, up as long as it is drawn. The
 * composer's wait for the network is one; the composer's page shows it arrive and leave.
 */
export function InlineSnackbarPage() {
  return (
    <Variants>
      <Note>
        Material 3's snackbar on Android and a glass capsule on iOS; no timer
        and no glyph. The composer tells a send's wait with it (page Composer).
      </Note>
      <Variant name="With its action">
        <InlineSnackbar
          text="Waiting for network · 1 queued"
          action={{ label: "Try now", onPress: NOTHING }}
        />
      </Variant>
      <Variant name="Words only">
        <InlineSnackbar text="Waiting for network · 1 queued" />
      </Variant>
    </Variants>
  );
}
