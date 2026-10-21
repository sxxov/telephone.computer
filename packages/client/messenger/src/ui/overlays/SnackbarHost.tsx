import { useEffect, useState } from "react";
import { useTheme } from "../theme/useTheme";
import { AndroidSnackbar, IosSnackbar } from "./native/snackbarViews";
import {
  snackbarLiftSlot,
  snackbarSlot,
  type SnackbarMessage,
} from "./snackbar";

/**
 * Where `snackbar` messages draw (DC-14), mounted once at the app's root:
 * Material 3's snackbar on Android, a capsule over the bottom edge on iOS,
 * both with the message's action. A newer message replaces the one shown. It
 * rests above the bottom bar a screen reports (`snackbar.liftAbove`).
 */
export function SnackbarHost() {
  const theme = useTheme();
  const [message, setMessage] = useState<r<SnackbarMessage> | null>(null);
  const [lift, setLift] = useState(0);
  useEffect(() => snackbarSlot.subscribe(setMessage), []);
  useEffect(
    () => snackbarLiftSlot.subscribe((height) => setLift(height ?? 0)),
    [],
  );
  const gone = () => snackbarSlot.clear();
  return theme.platform === "android" ? (
    <AndroidSnackbar message={message} lift={lift} onGone={gone} />
  ) : (
    <IosSnackbar message={message} lift={lift} onGone={gone} />
  );
}
