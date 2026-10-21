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
