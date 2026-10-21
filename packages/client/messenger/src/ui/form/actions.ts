/** One choice on a row: a swipe action, or an entry of the list a tap opens. */
export type RowAction = {
  label: string;
  /** Drawn red, and last on the sheet: the choice loses something. */
  destructive?: boolean;
  onPress: () => void;
};

/**
 * The platform's way to ask which of a few actions: the system action sheet
 * on iOS and the system alert with a button for each action on Android. The
 * app passes `nativeActions`; a test passes a fake, so no sheet is opened.
 */
export interface ActionPresenter {
  sheet(
    title: string,
    options: readonly string[],
    cancelIndex: number,
    destructiveIndex: number | undefined,
    onChoose: (index: number) => void,
  ): void;
  alert(
    title: string,
    buttons: readonly {
      text: string;
      style: "default" | "destructive" | "cancel";
      onPress?: () => void;
    }[],
    message?: string,
  ): void;
  /** Opens the share sheet with a message. */
  share(message: string): void;
}

/** The label of the sheet's and the alert's way out. */
const CANCEL_LABEL = "Cancel";

/**
 * Puts the actions on screen and runs the one the person picks. The
 * destructive action is last before Cancel, as the system draws it, and a
 * cancelled sheet runs nothing.
 *
 * @deprecated Use `dialogs.choose` (UL-14); screen cards move their callers.
 */
export function presentActions(
  presenter: r<ActionPresenter>,
  platform: "ios" | "android",
  title: string,
  actions: readonly r<RowAction>[],
): void {
  const ordered = [
    ...actions.filter((action: r<RowAction>) => action.destructive !== true),
    ...actions.filter((action: r<RowAction>) => action.destructive === true),
  ];
  if (platform === "ios") {
    const destructive = ordered.findIndex(
      (action: r<RowAction>) => action.destructive === true,
    );
    presenter.sheet(
      title,
      [...ordered.map((action: r<RowAction>) => action.label), CANCEL_LABEL],
      ordered.length,
      destructive === -1 ? undefined : destructive,
      (index: number) => ordered[index]?.onPress(),
    );
    return;
  }
  presenter.alert(title, [
    ...ordered.map((action: r<RowAction>) => ({
      text: action.label,
      style:
        action.destructive === true
          ? ("destructive" as const)
          : ("default" as const),
      onPress: action.onPress,
    })),
    { text: CANCEL_LABEL, style: "cancel" as const },
  ]);
}

/**
 * The system alert that tells the person how something ended, with its one OK.
 *
 * @deprecated Use `dialogs.tell` (UL-14); screen cards move their callers.
 */
export function tellOutcome(
  presenter: r<ActionPresenter>,
  title: string,
  message: string,
): void {
  presenter.alert(title, [{ text: "OK", style: "default" }], message);
}
