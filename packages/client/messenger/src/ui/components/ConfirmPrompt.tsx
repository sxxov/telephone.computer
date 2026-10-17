import { useEffect, useRef } from "react";
import { Alert, type AlertButton } from "react-native";
import type {
  ConfirmDialogAction,
  ConfirmDialogField,
  ConfirmDialogProps,
} from "./ConfirmDialog";

type PromptProps = ConfirmDialogProps & { field: ConfirmDialogField };

/** The action the person chose in the prompt, with the text they had typed. */
type Choice = { label: string; text: string };

/**
 * Where the prompt is. `idle`: not shown, `visible` is false. `showing`: on
 * screen. `working`: an action ran and the dialog is still `visible`, so the
 * screen is working on it; the prompt returns when no action is held back.
 */
type Phase = "idle" | "showing" | "working";

function buttonOf(
  action: r<ConfirmDialogAction>,
  chosen: (action: r<ConfirmDialogAction>, text: string | undefined) => void,
): AlertButton {
  return {
    text: action.label,
    style: action.tone === "destructive" ? "destructive" : "default",
    onPress: (text?: string) => chosen(action, text),
  };
}

/**
 * The iOS alert with a text field for a `ConfirmDialog` that asks for text.
 * `Alert.prompt` is imperative: it shows once and closes on any button, and
 * hands the text to that button alone. The dialog's props are declarative, so
 * this component keeps them true:
 *
 * - It shows the prompt when `visible` turns true (an effect on `visible`).
 * - A button hands its text to `field.onChangeText`; the action runs only once
 *   the screen has rendered with that text, so it reads the text it was given
 *   and not the one before. An action that is `disabled` then is not run, and
 *   the prompt returns with the text kept.
 * - The prompt closes on every button, so while the dialog is still `visible`
 *   after an action (a join that failed, with the reason in `message`) it
 *   returns as soon as no action is held back, with the text typed so far.
 * - Cancel runs `onCancel`. iOS has no back gesture, and an alert has no tap
 *   outside, so Cancel is the only way out besides an action.
 *
 * `autoCapitalize` is carried as the keyboard: `none` asks for the URL
 * keyboard, which never capitalises (the system prompt has no setting for it),
 * and anything else the default one.
 */
export function PromptAlert(props: r<PromptProps>): null {
  const latest = useRef(props);
  latest.current = props;
  const phase = useRef<Phase>("idle");
  const choice = useRef<Choice | null>(null);
  const working = useRef<string | null>(null);

  const present = (text: string) => {
    phase.current = "showing";
    const now = latest.current;
    Alert.prompt(
      now.title,
      now.message,
      [
        {
          text: now.cancelLabel ?? "Cancel",
          style: "cancel",
          onPress: () => {
            phase.current = "idle";
            latest.current.onCancel();
          },
        },
        ...now.actions.map((action: r<ConfirmDialogAction>) =>
          buttonOf(action, (chosen, typed) => {
            phase.current = "idle";
            const taken = typed ?? text;
            choice.current = { label: chosen.label, text: taken };
            latest.current.field.onChangeText(taken);
            settle();
          }),
        ),
      ],
      "plain-text",
      text,
      // The system prompt has no auto-capitalisation setting; the URL keyboard never capitalises, as a code that is case-sensitive needs.
      now.field.autoCapitalize === "none" ? "url" : "default",
    );
  };

  /** Runs the chosen action, once the screen holds the text it was chosen with. */
  const settle = (): boolean => {
    const picked = choice.current;
    const now = latest.current;
    if (picked === null || now.field.value !== picked.text) return false;
    choice.current = null;
    const action = now.actions.find(
      (candidate: r<ConfirmDialogAction>) => candidate.label === picked.label,
    );
    if (action === undefined) return false;
    if (action.disabled === true) {
      present(picked.text);
      return false;
    }
    working.current = action.label;
    phase.current = "working";
    action.onPress();
    return true;
  };

  useEffect(() => {
    if (!props.visible) {
      phase.current = "idle";
      choice.current = null;
      working.current = null;
      return;
    }
    if (settle() || choice.current !== null) return;
    if (phase.current === "idle") {
      present(props.field.value);
      return;
    }
    if (phase.current !== "working") return;
    const held = props.actions.some(
      (action: r<ConfirmDialogAction>) =>
        action.label === working.current && action.disabled === true,
    );
    if (!held) present(props.field.value);
  });
  return null;
}
