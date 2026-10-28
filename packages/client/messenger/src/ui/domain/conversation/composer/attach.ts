import type { ComposerRowProps } from "./types";

/**
 * The Attach button's form: its menu, the button switched off while the chat
 * takes nothing from here, none at all when the chat takes no kind of
 * attachment (a button that opens an empty menu helps nobody), or, while the
 * chat's capability is not known yet, the button in its enabled look with
 * nothing behind it, so its place is there at first paint (OWN-6).
 */
export function attachForm(
  row: r<Pick<ComposerRowProps, "attach" | "disabled" | "pending">>,
): "menu" | "off" | "pending" | "none" {
  if (row.attach === undefined) return "none";
  if (row.pending === true) return "pending";
  if (row.disabled === true) return "off";
  return row.attach.items.length === 0 ? "none" : "menu";
}

/** A press that does nothing: the switched-off buttons take it, because a button needs one. */
export const NOTHING = () => undefined;
