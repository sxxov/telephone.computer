import { useEffect, useState } from "react";
import { Snackbar } from "../components/Snackbar";
import { snackbarSlot, type SnackbarMessage } from "./snackbar";

/**
 * Where `snackbar` messages draw, mounted once at the app's root (UL-14
 * mounts it). Stub: today's snackbar, which keeps the action on Android only;
 * UL-14 keeps it on both. Known gap: the current Android dev client lacks the
 * snackbar's native handler, so it draws nothing there yet (UL-14 fixes it).
 */
export function SnackbarHost() {
  const [message, setMessage] = useState<r<SnackbarMessage> | null>(null);
  useEffect(() => snackbarSlot.subscribe(setMessage), []);
  return (
    <Snackbar
      message={message?.text ?? null}
      {...(message?.action === undefined ? {} : { action: message.action })}
    />
  );
}
