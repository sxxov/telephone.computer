import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { AskField, RepliedQuote, ReplySheet as SheetFrame } from "../../../ui";
import type { DraftStore } from "../../../data/drafts";
import { usePaidAccount } from "../../groups/api";
import {
  useRefinement,
  useSuggestionSlot,
  type SuggestionScope,
} from "../../suggestions/api";
import type { AskState } from "../../suggestions/refinements";
import type {
  SuggestionSource,
  SuggestionTarget,
} from "../../suggestions/requests";
import type { SlotView } from "../../suggestions/slot";
import type { RepliedRow } from "../replied";
import { pickSuggestion } from "../reply-start";
import { sourcesRoute } from "../routes";
import { SheetOptions } from "./SheetOptions";

type ReplySheetViewProps = {
  replied: RepliedRow | null;
  view: SlotView;
  askText: string;
  askState: AskState;
  /** The Ask field takes the keyboard as the sheet appears. */
  autoFocus: boolean;
  maxHeight: number;
  onPick: (text: string) => void;
  onOpenSource: (source: r<SuggestionSource>) => void;
  onRetry: () => void;
  onAsk: (text: string) => void;
  onAskNow: () => void;
  onAskFocus: (focused: boolean) => void;
  onCollapse: () => void;
  /** The sheet's layout has been still: its height is final. */
  onSettled: () => void;
  /** The sheet has been told to go and is drawn once more without its rows' own exits. */
  closing: boolean;
};

/**
 * The reply sheet, up (C137), on the kit's `ReplySheet`: it has taken over
 * from the message's inline group and sits above the composer, which stays in
 * view below it. The message it answers is not copied into it: the timeline
 * holds the message itself just above the sheet, with the rest dimmed
 * (DR-17, R3-26). Top to bottom: the real reply when there is one, three
 * suggestions, and the "Ask…" field.
 */
function ReplySheetView(props: r<ReplySheetViewProps>) {
  return (
    <SheetFrame
      maxHeight={props.maxHeight}
      onSettled={props.onSettled}
      onCollapse={props.onCollapse}
      collapseLabel="Hide reply suggestions"
      replied={
        props.replied === null ? null : (
          <RepliedQuote name={props.replied.name} text={props.replied.text} />
        )
      }
      suggestions={
        <SheetOptions
          answer={props.askState.answer}
          asking={props.askState.status === "asking"}
          view={props.view}
          onPick={props.onPick}
          onOpenSource={props.onOpenSource}
          onRetry={props.onRetry}
          closing={props.closing}
        />
      }
      ask={
        <AskField
          text={props.askText}
          state={props.askState}
          autoFocus={props.autoFocus}
          onChange={props.onAsk}
          onSubmit={props.onAskNow}
          onFocus={props.onAskFocus}
        />
      }
    />
  );
}

export type ReplySheetProps = {
  scope: SuggestionScope;
  /** The message the sheet is for. */
  target: SuggestionTarget;
  /** Its real reply, shown first; null when it has none or the message is older than the loaded pages. */
  replied: RepliedRow | null;
  drafts: DraftStore;
  /** The sheet opened on its Ask field (the composer's wand). */
  ask: boolean;
  maxHeight: number;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  /** Shrinks the sheet back into its strip. */
  onCollapse: () => void;
  /**
   * The Ask field has the keyboard or holds text (true), or neither (false),
   * and false as the sheet goes: the composer's row gives way while it is true.
   */
  onAsking: (asking: boolean) => void;
  /**
   * The sheet has been laid out for its target (its key), and has gone
   * (null): from the first, the timeline holds the message over it.
   */
  onShown: (targetKey: string | null) => void;
};

/** Tells the conversation whether the Ask field is in use, and that it is not once the sheet goes. */
function useAskingReport(
  focused: boolean,
  text: string,
  onAsking: (asking: boolean) => void,
): void {
  const asking = focused || text !== "";
  useEffect(() => onAsking(asking), [asking, onAsking]);
  useEffect(() => () => onAsking(false), [onAsking]);
}

/**
 * The reply sheet of one message: the Space's suggestions for it, and the Ask
 * field, which asks P3-07's refine request for a reply written to what the
 * person types, once they pause; the answer joins the suggestions. Picking a
 * suggestion fills the composer and shrinks the sheet back; the memories a
 * suggestion came from open their sources. The ask is cleared when the sheet
 * goes or moves to another message. While the Ask field has the keyboard or
 * holds text, the composer's row gives way to it (DR-17), so one field shows.
 */
export function ReplySheet(props: r<ReplySheetProps>) {
  const router = useRouter();
  const paid = usePaidAccount();
  const ownId = paid.kind === "ready" ? paid.account.userId : null;
  const { scope, target, onCollapse } = props;
  const slot = useSuggestionSlot(scope, target);
  const asking = useRefinement(
    props.drafts,
    scope.connection.connectionId,
    scope.chat,
  );
  // Going is two commits: the first draws the sheet without its rows' own exits, the second removes it, so no row's exit runs
  // outside its panel (UL-71-PUSH-6 N2).
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (closing) onCollapse();
  }, [closing, onCollapse]);
  const [askText, setAskText] = useState("");
  const [askFocused, setAskFocused] = useState(false);
  useAskingReport(askFocused, askText, props.onAsking);
  const { onShown } = props;
  useEffect(() => () => onShown(null), [onShown]);
  const { clear } = asking;
  useEffect(() => {
    setAskText("");
    clear();
    return clear;
  }, [target.targetKey]);
  const request = (instruction: string) => ({
    connection: scope.connection,
    chatKey: scope.chatKey,
    target,
    instruction,
  });
  return (
    <ReplySheetView
      replied={props.replied}
      view={slot.view}
      askText={askText}
      askState={asking.state}
      autoFocus={props.ask}
      maxHeight={props.maxHeight}
      onPick={(text: string) =>
        pickSuggestion(text, {
          fill: props.onFill,
          close: () => setClosing(true),
        })
      }
      onOpenSource={(source: r<SuggestionSource>) =>
        router.push(
          sourcesRoute(
            source.memoryId,
            source.ownerId === ownId ? null : source.ownerId,
          ),
        )
      }
      onRetry={slot.retry}
      onAsk={(text: string) => {
        setAskText(text);
        asking.ask(request(text));
      }}
      onAskNow={() => asking.now(request(askText))}
      onAskFocus={setAskFocused}
      onSettled={() => onShown(target.targetKey)}
      onCollapse={() => setClosing(true)}
      closing={closing}
    />
  );
}
