import type { RefinementState } from "./refinements";

/** What the refine row says about the wand's last press; null when it has nothing to say. */
export function refineStatus(state: r<RefinementState>): string | null {
  switch (state.kind) {
    case "idle":
      return null;
    case "asking":
    case "running":
      return "Refining your draft…";
    case "filled":
      return "Your draft was refined. Check it before sending.";
    case "stale":
      return "Your draft changed, so the refinement was not used.";
    case "failed":
      return state.reason;
  }
}

/** Whether a press of the wand is still being answered. */
export function refineBusy(state: r<RefinementState>): boolean {
  return state.kind === "asking" || state.kind === "running";
}
