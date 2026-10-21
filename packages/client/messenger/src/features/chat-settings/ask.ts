import { dialogs, type ConfirmOptions } from "../../ui";

/** Asks the question in the app's dialog, and runs `go` once the person goes ahead. */
export function askFirst(question: r<ConfirmOptions>, go: () => void): void {
  void dialogs.confirm(question).then((ahead: boolean) => {
    if (ahead) go();
  });
}
