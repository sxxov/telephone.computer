/**
 * What the native confirmation dialog takes (its `ConfirmDialogProps`, which
 * this plain module does not import so that its tests need no React Native).
 */
type DialogProps = {
  visible: boolean;
  title: string;
  message?: string;
  field?: {
    label: string;
    value: string;
    onChangeText: (text: string) => void;
    autoCapitalize?: "none" | "sentences" | "words";
  };
  actions: readonly {
    label: string;
    tone?: "default" | "destructive";
    onPress: () => void;
  }[];
  onCancel: () => void;
};

/** One thing the person can choose in a confirmation. */
type ConfirmAction = {
  label: string;
  /** `destructive` is a loss the dialog asks about: red, and an action sheet on iOS. */
  tone?: "default" | "destructive";
  /** Runs after the dialog closes, with the text typed in its field ("" without one). */
  run: (text: string) => void;
};

/** A question the screen asks before a change that cannot be undone or that gives someone more power. */
export type Confirmation = {
  title: string;
  message?: string;
  /** The dialog also asks for a line of text, such as an address. */
  field?: { label: string; autoCapitalize?: "none" | "sentences" | "words" };
  actions: readonly ConfirmAction[];
};

/**
 * The props of the native dialog that asks `asked` with `text` typed so far:
 * hidden when nothing is asked. Every action closes the dialog first, then runs.
 */
export function confirmDialogProps(
  asked: r<Confirmation> | null,
  text: string,
  on: r<{ onText: (text: string) => void; close: () => void }>,
): DialogProps {
  if (asked === null)
    return { visible: false, title: "", actions: [], onCancel: on.close };
  return {
    visible: true,
    title: asked.title,
    ...(asked.message === undefined ? {} : { message: asked.message }),
    ...(asked.field === undefined
      ? {}
      : {
          field: {
            label: asked.field.label,
            value: text,
            onChangeText: on.onText,
            ...(asked.field.autoCapitalize === undefined
              ? {}
              : { autoCapitalize: asked.field.autoCapitalize }),
          },
        }),
    actions: asked.actions.map((action: r<ConfirmAction>) => ({
      label: action.label,
      ...(action.tone === undefined ? {} : { tone: action.tone }),
      onPress: () => {
        on.close();
        action.run(text);
      },
    })),
    onCancel: on.close,
  };
}
