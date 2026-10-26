import { useTheme } from "../../theme/useTheme";
import { AndroidConfirm } from "./ConfirmDialogAndroid";
import { IosConfirm } from "./ConfirmDialogIos";
import { PromptAlert } from "./ConfirmPrompt";

export type ConfirmDialogAction = {
  label: string;
  onPress: () => void;
  /**
   * `destructive` is the loss the dialog asks about; `provider` is a
   * "Confirm with Apple" button, which starts that provider's own
   * re-authentication and is otherwise an ordinary action.
   */
  tone?: "default" | "destructive" | "provider";
  disabled?: boolean;
};

/** A line of text the dialog asks for, such as a name or an invitation code. */
export type ConfirmDialogField = {
  /** The screen-reader name, shown too as the placeholder. */
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  autoCapitalize?: "none" | "sentences" | "words";
};

export type ConfirmDialogProps = {
  visible: boolean;
  title: string;
  message?: string;
  /** Text the dialog asks for, under the message. */
  field?: ConfirmDialogField;
  /** What the dialog can do, above Cancel. */
  actions: readonly ConfirmDialogAction[];
  /** Runs for Cancel, a tap outside the dialog and the system's back gesture. */
  onCancel: () => void;
  cancelLabel?: string;
};

/**
 * A confirmation that asks before something that cannot be undone, as the
 * platform asks it. iOS: the system action sheet when an action is
 * destructive and the system alert otherwise (`@expo/ui`), and an alert with a
 * text field (`Alert.prompt`) when the dialog asks for text. Android: a
 * Material 3 `AlertDialog` (Jetpack Compose), with a `TextField` when it asks
 * for text. It is shown while `visible` and closes without choosing on
 * Cancel, a tap outside it or the back gesture, which run `onCancel`.
 *
 * It is the renderer of `DialogHost` (UL-14). A screen asks through
 * `dialogs` rather than drawing it; direct use is deprecated (UL-30).
 */
export function ConfirmDialog(props: r<ConfirmDialogProps>) {
  const theme = useTheme();
  if (theme.platform === "android") return <AndroidConfirm {...props} />;
  if (props.field !== undefined)
    return <PromptAlert {...props} field={props.field} />;
  return <IosConfirm {...props} />;
}
