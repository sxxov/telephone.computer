import { createContext, useContext, useState, type ReactNode } from "react";
import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";
import { confirmDialogProps, type Confirmation } from "./confirm";

type Ask = (confirmation: r<Confirmation>) => void;

const AskContext = createContext<Ask>(() => undefined);

/**
 * Asks the screen's confirmations through one native dialog. The dialog is
 * a sibling of the form, never one of its rows (a form's children are native
 * views), so the sections of the form ask through context (`useConfirm`).
 */
export function ConfirmHost(props: r<{ children: ReactNode }>) {
  const [asked, setAsked] = useState<r<Confirmation> | null>(null);
  const [text, setText] = useState("");
  const ask: Ask = (confirmation) => {
    setText("");
    setAsked(confirmation);
  };
  return (
    <AskContext value={ask}>
      {props.children}
      <ConfirmDialog
        {...confirmDialogProps(asked, text, {
          onText: setText,
          close: () => setAsked(null),
        })}
      />
    </AskContext>
  );
}

/** The way to ask a confirmation from inside a `ConfirmHost`. */
export function useConfirm(): Ask {
  return useContext(AskContext);
}
