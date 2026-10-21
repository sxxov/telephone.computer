import { useEffect, useState } from "react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { dialogSlot, type DialogRequest } from "./dialogs";

/**
 * Where `dialogs` draw (DC-13), mounted once at the app's root: the system
 * alert on iOS (with a text field for `prompt`), Material 3's `AlertDialog`
 * on Android, whose actions sit side by side while they fit and stack when
 * they do not (a `choose`). A loss is in the destructive role; Cancel (or
 * OK, for `tell`) closes it, as do a tap outside and Back, which answer
 * nothing. The renderer is `ConfirmDialog`, the kit's one native dialog.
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
