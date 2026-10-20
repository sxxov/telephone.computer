import { useEffect, useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { dialogSlot, type DialogRequest } from "./dialogs";

/**
 * Where `dialogs` draw, mounted once at the app's root (UL-14 mounts it).
 * Stub: today's confirm dialog for every kind; UL-14 draws the system alert,
 * confirmation dialog and Material dialog.
 */
export function DialogHost() {
  const [request, setRequest] = useState<r<DialogRequest> | null>(null);
  const [text, setText] = useState("");
  useEffect(
    () =>
      dialogSlot.subscribe((next: r<DialogRequest> | null) => {
        setText(next?.field?.initial ?? "");
        setRequest(next);
      }),
    [],
  );
  if (request === null) return null;
  return (
    <ConfirmDialog
      visible
      title={request.title}
      {...(request.message === undefined ? {} : { message: request.message })}
      {...(request.field === undefined
        ? {}
        : {
            field: {
              label: request.field.label,
              value: text,
              onChangeText: setText,
            },
          })}
      actions={request.actions.map((action) => ({
        label: action.label,
        tone: action.tone,
        onPress: () => action.run(text),
      }))}
      cancelLabel={request.cancelLabel}
      onCancel={request.onCancel}
    />
  );
}
