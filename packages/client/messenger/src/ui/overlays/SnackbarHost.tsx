import { useEffect, useState } from "react";
import { useTheme } from "../theme/useTheme";
import { AndroidSnackbar, IosSnackbar } from "./native/snackbarViews";
import { snackbarSlot, type SnackbarMessage } from "./snackbar";

/**
 * Where `snackbar` messages draw (DC-14), mounted once at the app's root:
 * Material 3's snackbar on Android, a capsule over the bottom edge on iOS,
 * both with the message's action. A newer message replaces the one shown.
 */
export function SnackbarHost() {
  const theme = useTheme();
  const [message, setMessage] = useState<r<SnackbarMessage> | null>(null);
  useEffect(() => snackbarSlot.subscribe(setMessage), []);
  const gone = () => snackbarSlot.clear();
  return theme.platform === "android" ? (
    <AndroidSnackbar message={message} onGone={gone} />
  ) : (
    <IosSnackbar message={message} onGone={gone} />
  );
}
