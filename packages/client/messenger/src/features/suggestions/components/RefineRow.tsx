import type { CanonicalChatRef } from "@common/contracts/source";
import { useEffect, useRef, useState } from "react";
import type { DraftStore } from "../../../data/drafts";
import type { ReadConnection } from "../../../native/read-model";
import { useRefinement } from "../api";
import { refineBusy, refineStatus } from "../refine-status";
import type { SuggestionTarget } from "../requests";
import { RefineRowView } from "./RefineRowView";

type RefineRowProps = {
  drafts: DraftStore;
  connection: ReadConnection;
  chat: CanonicalChatRef;
  chatKey: string;
  /** The message the refinement is for. */
  target: SuggestionTarget;
  /** The prompt field is open (the wand opened it, or the row was tapped). */
  open: boolean;
  onOpen: () => void;
  /** The refinement filled the composer: the sheet has done its work. */
  onFilled: () => void;
};

/**
 * The magic wand of the reply sheet (P3-07): an optional instruction for a
 * revision of the composer's draft for this message, and how it went. A
 * refinement that ends in a filled draft closes the sheet; one that did not
 * says why and leaves the row open. An ended refinement's message is cleared
 * when the sheet goes.
 */
export function RefineRow(props: r<RefineRowProps>) {
  const { target } = props;
  const refinement = useRefinement(
    props.drafts,
    props.connection.connectionId,
    props.chat,
  );
  const [instruction, setInstruction] = useState("");
  const { state, dismiss } = refinement;
  // A refinement that ended while the sheet was away is not this sheet's to act on: it is cleared as the row mounts.
  const armed = useRef(false);
  useEffect(() => {
    if (!armed.current || state.kind !== "filled") return;
    dismiss();
    props.onFilled();
  }, [state.kind]);
  useEffect(() => {
    dismiss();
    armed.current = true;
    return () => dismiss();
  }, []);
  return (
    <RefineRowView
      open={props.open}
      instruction={instruction}
      busy={refineBusy(state)}
      status={refineStatus(state)}
      onOpen={props.onOpen}
      onInstruction={setInstruction}
      onRefine={() => {
        refinement.start({
          connection: props.connection,
          chatKey: props.chatKey,
          target,
          instruction,
        });
        setInstruction("");
      }}
    />
  );
}
