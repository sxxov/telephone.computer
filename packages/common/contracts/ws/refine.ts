import { type } from "arktype";
import {
  MAX_REFINE_DRAFT_LENGTH,
  MAX_REFINE_INSTRUCTION_LENGTH,
} from "../limits";

// The magic wand's frames on a `refine` job's socket (P3-07, target §4.2).
// The requesting device streams the target (a window ending with it), then
// one `draft`; the worker answers that device only, with one `refined` bound
// to the same draft revision, then `done`.

/** The composer draft's revision as the device counts it; the job is asked for one revision. */
const DraftRevision = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);

/**
 * The draft the wand revises and the user's instruction, for the draft
 * revision the device named when it asked for the job. Both are user
 * content: they go only to the job's worker, never to the API. The draft may
 * be empty (the instruction says what to write) and so may the instruction
 * (the wand then tidies the draft), but not both.
 */
export const DraftFrame = type({
  "+": "reject",
  kind: "'draft'",
  draftRevision: DraftRevision,
  text: type("string").atMostLength(MAX_REFINE_DRAFT_LENGTH),
  instruction: type("string").atMostLength(MAX_REFINE_INSTRUCTION_LENGTH),
}).narrow(
  (frame: r<{ text: string; instruction: string }>) =>
    frame.text.trim() !== "" || frame.instruction.trim() !== "",
);
export type DraftFrame = typeof DraftFrame.infer;

/** The revised draft, for the draft revision the job was asked for. */
export const RefinedFrame = type({
  "+": "reject",
  kind: "'refined'",
  draftRevision: DraftRevision,
  text: type("string > 0").atMostLength(MAX_REFINE_DRAFT_LENGTH),
});
export type RefinedFrame = typeof RefinedFrame.infer;

/**
 * @public
 * How the device reads a `refined` frame: the text to fill the composer with
 * when it answers the draft revision the device asked about, else `stale`.
 * The draft store then fills the composer only if the draft is still that
 * revision (DraftStore.applyRefinement), so text the user typed meanwhile is
 * never overwritten. M2e's wand calls it; remove this tag when it does.
 */
export function refinedFill(
  frame: r<RefinedFrame>,
  draftRevision: number,
): { kind: "fill"; text: string } | { kind: "stale" } {
  return frame.draftRevision === draftRevision
    ? { kind: "fill", text: frame.text }
    : { kind: "stale" };
}
