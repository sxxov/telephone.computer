import type { ReactNode } from "react";
import type { ComposerModel } from "../hooks/useComposer";
import { AttachMenu } from "./AttachMenu";
import { ComposerView } from "./ComposerView";

type ComposerProps = {
  model: ComposerModel;
  /** Opens the refine panel; null when there is nothing to refine for. */
  onRefine: (() => void) | null;
  /** The reply's strip, the one reply indicator, above the rest of the composer; null when there is no reply. */
  strip: ReactNode;
  /** The reply sheet's Ask field is in use: only the strip and the notices show. */
  hideRow?: boolean;
};

/** The composer, whose Attach button is the platform's own menu (see `AttachMenu`). */
export function Composer(props: r<ComposerProps>) {
  const { model } = props;
  return (
    <ComposerView
      model={model}
      attach={
        <AttachMenu
          choices={model.attachChoices}
          disabled={!model.sends}
          onChoose={model.attach}
        />
      }
      onRefine={props.onRefine}
      strip={props.strip}
      hideRow={props.hideRow === true}
    />
  );
}
