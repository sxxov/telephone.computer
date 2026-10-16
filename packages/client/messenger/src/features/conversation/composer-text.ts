import { createContext } from "react";

/**
 * What the composer holds now. Only the inline suggestion cards read it (their
 * first option shows Check once its text is in the composer), so typing draws
 * those and not every row of the timeline.
 */
export const ComposerTextContext = createContext("");
