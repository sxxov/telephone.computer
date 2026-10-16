import { useEffect, useState } from "react";
import { Keyboard } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";

/** Whether the on-screen keyboard is up: the composer then sits just above it, not above the home indicator. */
export function useKeyboardOpen(): boolean {
  const ios = useTheme().platform === "ios";
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener(
      ios ? "keyboardWillShow" : "keyboardDidShow",
      () => setOpen(true),
    );
    const hidden = Keyboard.addListener(
      ios ? "keyboardWillHide" : "keyboardDidHide",
      () => setOpen(false),
    );
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [ios]);
  return open;
}
