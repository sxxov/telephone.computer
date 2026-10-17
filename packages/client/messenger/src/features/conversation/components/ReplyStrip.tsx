import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import type { SuggestionTarget } from "../../suggestions/requests";
import type { Original } from "../replied";
import type { ReplySheet } from "../reply-sheet";
import { CollapsedStrip } from "./CollapsedStrip";

export type ReplyStripProps = {
  sheet: ReplySheet;
  scope: SuggestionScope;
  /** The message the sheet is for; null for a message older than the loaded pages. */
  original: Original | null;
  /** Ends the reply: the strip and the sheet go. */
  onClose: () => void;
};

/** The strip of one message: it reads the options the inline card and the sheet read, for their count. */
function Counted(props: r<ReplyStripProps & { target: SuggestionTarget }>) {
  const slot = useSuggestionSlot(props.scope, props.target);
  const { original } = props;
  return (
    <CollapsedStrip
      name={original?.name ?? "Earlier message"}
      text={original?.text ?? ""}
      count={slot.view.kind === "options" ? slot.view.options.length : 0}
      onExpand={props.sheet.expand}
      onClose={props.onClose}
    />
  );
}

/**
 * The reply sheet's strip (ui.md 3.4): the row above the composer that stays
 * while the sheet is set for a message, whether or not the half sheet is open
 * over the conversation. Nothing while there is no message.
 */
export function ReplyStrip(props: r<ReplyStripProps>) {
  const { target } = props.sheet.state;
  if (target === null) return null;
  return <Counted {...props} target={target} />;
}
