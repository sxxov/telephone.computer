import type { LocalConnection } from "@common/contracts/connector";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useState } from "react";
import type { DraftStore } from "../../../data/drafts";
import { useRefinement } from "../api";
import type { SuggestionTarget } from "../requests";
import { RefinePanel } from "./RefinePanel";

type RefineBarProps = {
  drafts: DraftStore;
  connection: LocalConnection;
  chat: CanonicalChatRef;
  chatKey: string;
  /** The target the wand was opened for; null when it is closed. */
  target: SuggestionTarget | null;
  onClose: () => void;
};

/** The magic wand of one chat's composer, for the target it was opened from. */
export function RefineBar(props: r<RefineBarProps>) {
  const { target } = props;
  const refinement = useRefinement(
    props.drafts,
    props.connection.connectionId,
    props.chat,
  );
  const [instruction, setInstruction] = useState("");
  return (
    <RefinePanel
      state={refinement.state}
      open={target !== null}
      instruction={instruction}
      onInstruction={setInstruction}
      onRefine={() => {
        if (target === null) return;
        refinement.start({
          connection: props.connection,
          chatKey: props.chatKey,
          target,
          instruction,
        });
        setInstruction("");
      }}
      onClose={() => {
        refinement.dismiss();
        props.onClose();
      }}
    />
  );
}
