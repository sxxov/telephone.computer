import type { SnackbarHostRef } from "@expo/ui/jetpack-compose";
import * as Sentry from "@sentry/react-native";
import { useEffect, useRef, useState } from "react";
import type { Action } from "../../primitives/vocabulary";
import { SnackbarSurface } from "./snackbarSurface";

/**
 * Android's standing notice: Material 3's snackbar, from a Compose
 * `SnackbarHost` that stands in the page's flow and holds its snackbar until
 * the notice is taken away (indefinite: it does not time out, as the overlay
 * snackbar does). The action is M3's trailing text action. M3 closes a snackbar
 * when its action is pressed, so while the notice stands it is shown again at
 * once: the press is answered and the wait is still told. A change of words is a
 * new notice (the caller keys it), never a second snackbar queued behind one that
 * does not end. A failure to show is reported, never thrown.
 */
export function InlineSnackbarAndroid(
  props: r<{ text: string; action?: r<Action> }>,
) {
  const host = useRef<SnackbarHostRef>(null);
  const [ready, setReady] = useState(false);
  const press = useRef(props.action?.onPress);
  press.current = props.action?.onPress;
  const label = props.action?.label;
  useEffect(() => {
    const shown = host.current;
    if (!ready || shown === null) return undefined;
    let standing = true;
    const show = (): void => {
      shown
        .showSnackbar({
          message: props.text,
          ...(label === undefined ? {} : { actionLabel: label }),
          duration: "indefinite",
        })
        .then((result) => {
          if (result !== "actionPerformed") return;
          press.current?.();
          if (standing) show();
        })
        .catch((error: unknown) => {
          Sentry.captureException(error);
        });
    };
    show();
    return () => {
      standing = false;
    };
  }, [ready, props.text, label]);
  return <SnackbarSurface hostRef={host} onReady={() => setReady(true)} />;
}
