import { useEffect, useState } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/useTheme";
import { AndroidSnackbar, IosSnackbar } from "./native/snackbarViews";
import { snackbarBottom } from "./snackbarPlace";
import {
  snackbarLiftSlot,
  snackbarSlot,
  type SnackbarMessage,
} from "./snackbar";

/**
 * Where `snackbar` messages draw (DC-14), mounted once at the app's root:
 * Material 3's snackbar on Android, a capsule over the bottom edge on iOS,
 * both with the message's action. A newer message replaces the one shown. It
 * rests above the system's bar, the bottom bar a screen reports
 * (`snackbar.liftAbove`) and the keyboard, so it is never behind either.
 */
export function SnackbarHost() {
  const theme = useTheme();
  const [message, setMessage] = useState<r<SnackbarMessage> | null>(null);
  const [lift, setLift] = useState(0);
  const inset = useSafeAreaInsets().bottom;
  const keyboard = useKeyboardState((state) =>
    state.isVisible ? state.height : 0,
  );
  useEffect(() => snackbarSlot.subscribe(setMessage), []);
  useEffect(
    () => snackbarLiftSlot.subscribe((height) => setLift(height ?? 0)),
    [],
  );
  const gone = () => snackbarSlot.clear();
  const bottom = snackbarBottom({ inset, lift, keyboard });
  return theme.platform === "android" ? (
    <AndroidSnackbar message={message} bottom={bottom} onGone={gone} />
  ) : (
    <IosSnackbar message={message} bottom={bottom} onGone={gone} />
  );
}
