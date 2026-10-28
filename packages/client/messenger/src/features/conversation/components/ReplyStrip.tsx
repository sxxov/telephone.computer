import { countText } from "../../../lib/format";
import { ReplyStrip as Strip } from "../../../ui";
import type { DraftStore } from "../../../data/drafts";
import type { ReplyContext } from "../../composer/reply-context";
import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import type { SuggestionTarget } from "../../suggestions/requests";
import type { Original, RepliedRow } from "../replied";
import type { ReplySheet as Sheet } from "../reply-sheet";
import type { Dock } from "../useDock";
import { ReplySheet } from "./ReplySheet";

export type ReplyStripProps = {
  sheet: Sheet;
  /** The paid group's suggestion scope; null outside one, where a reply has no sheet. */
  scope: SuggestionScope | null;
  /** The message the sheet is for and its real reply; null for a message older than the loaded pages. */
  original: Original | null;
  replied: RepliedRow | null;
  /** The reply the draft carries; null when the person is not replying. */
  reply: ReplyContext | null;
  drafts: DraftStore;
  /** The dock the strip is drawn by: its room, and where the strip tells it the room it takes. */
  dock: Dock;
  /** How tall the sheet may be (`sheetRoom`). */
  maxHeight: number;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  /** Ends the reply: the strip and the sheet go. */
  onClose: () => void;
  /** The sheet's Ask field has the keyboard or holds text (true), or neither (false). */
  onAsking: (asking: boolean) => void;
  /** The sheet has measured itself for this target (its key), or gone (null). */
  onSheetShown: (targetKey: string | null) => void;
  /** The reply has ended and the strip is going back into the field (`useLeaving` holds it for that). */
  leaving?: boolean;
};

/** What a screen reader says the strip's press does. */
function expandLabel(name: string, count: number): string {
  if (count <= 0) return `Show reply suggestions for ${name}'s message`;
  return `Show ${countText(count, "reply suggestion")} for ${name}'s message`;
}

/** The strip: the message it answers, the suggestions waiting, and Cancel. */
function CollapsedStrip(
  props: r<{
    name: string;
    text: string;
    count: number;
    onExpand: (() => void) | null;
    onClose: () => void;
    leaving: boolean;
    dock: Dock;
  }>,
) {
  const { onExpand, dock } = props;
  return (
    <Strip
      name={props.name}
      text={props.text}
      count={props.count}
      expand={
        onExpand === null
          ? null
          : { onPress: onExpand, label: expandLabel(props.name, props.count) }
      }
      replyingLabel={`Replying to ${props.name}`}
      onClose={props.onClose}
      closeLabel="Cancel reply"
      leaving={props.leaving}
      dock={{
        room: dock,
        onMeasured: (room: number) =>
          dock.send({ kind: "strip-measured", room, native: true }),
      }}
    />
  );
}

/** The strip of one message: it reads the options the inline group and the sheet read, for their count. */
function Counted(
  props: r<
    ReplyStripProps & { scope: SuggestionScope; target: SuggestionTarget }
  >,
) {
  const slot = useSuggestionSlot(props.scope, props.target);
  const { original } = props;
  return (
    <CollapsedStrip
      name={original?.name ?? "Earlier message"}
      text={original?.text ?? ""}
      count={slot.view.kind === "options" ? slot.view.options.length : 0}
      onExpand={props.sheet.expand}
      onClose={props.onClose}
      leaving={props.leaving === true}
      dock={props.dock}
    />
  );
}

/**
 * What floats above the composer for a reply (C137): the reply sheet while it
 * is up, its strip once it is shrunk back, and for a reply with no sheet (no
 * suggestions for that message) the same strip saying what it answers. It is
 * the one reply indicator: the composer draws none of its own. Nothing while
 * there is no reply.
 */
export function ReplyStrip(props: r<ReplyStripProps>) {
  const { sheet, scope } = props;
  const { target } = sheet.state;
  if (target !== null && scope !== null && sheet.state.expanded)
    return (
      <ReplySheet
        scope={scope}
        target={target}
        replied={props.replied}
        drafts={props.drafts}
        ask={sheet.state.ask}
        maxHeight={props.maxHeight}
        onFill={props.onFill}
        onCollapse={sheet.collapse}
        onAsking={props.onAsking}
        onShown={props.onSheetShown}
      />
    );
  if (target !== null && scope !== null)
    return <Counted {...props} scope={scope} target={target} />;
  if (props.reply === null) return null;
  return (
    <CollapsedStrip
      name={props.reply.name ?? "Earlier message"}
      text={props.reply.text ?? ""}
      count={0}
      onExpand={null}
      onClose={props.onClose}
      leaving={props.leaving === true}
      dock={props.dock}
    />
  );
}
