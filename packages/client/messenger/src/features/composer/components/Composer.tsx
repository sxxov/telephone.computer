import type { ReactNode } from "react";
import type { ComposerModel } from "../hooks/useComposer";
import type { ReplyContext } from "../reply-context";
import { AttachMenu } from "./AttachMenu";
import { ComposerView } from "./ComposerView";

type ComposerProps = {
  model: ComposerModel;
  /** The reply being written; null when none, or when the person is not replying. */
  reply: ReplyContext | null;
  /** Opens the refine panel; null when there is nothing to refine for. */
  onRefine: (() => void) | null;
  /** The reply sheet's strip, above the rest of the composer; null when there is none. */
  strip: ReactNode;
};

/** The composer, whose Attach button is the platform's own menu (see `AttachMenu`). */
export function Composer(props: r<ComposerProps>) {
  const { model } = props;
  return (
    <ComposerView
      model={model}
      reply={props.reply}
      attach={
        <AttachMenu
          choices={model.attachChoices}
          disabled={!model.sends}
          onChoose={model.attach}
        />
      }
      onRefine={props.onRefine}
      strip={props.strip}
    />
  );
}
