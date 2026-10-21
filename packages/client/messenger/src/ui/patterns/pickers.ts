import { createSlot } from "../overlays/slot";
import type { PickerChoice } from "./SearchablePickerSheet";

type PickOptions = {
  title: string;
  /** Every choice; the sheet keeps those whose words hold the search (title, subtitle, value or key). */
  choices: readonly PickerChoice[];
  /** The key of the current choice. */
  selected?: string;
  /** The search field's placeholder: "Search countries". */
  placeholder: string;
  /** What the list says when no choice matches. */
  empty?: string;
};

/** The pick on screen, with how it ends: a key, or null when the person dismissed the sheet. */
export type PickRequest = PickOptions & {
  settle: (key: string | null) => void;
};

/** The pick on screen; `PickerHost` draws it. */
export const pickerSlot = createSlot<PickRequest>();

/**
 * A searchable single choice asked from anywhere, a native form's row
 * included (a form's children are native views, so a sheet is never one of
 * them): the caller awaits the key, and `PickerHost`, mounted once beside
 * the screen's content, draws the `SearchablePickerSheet`. It resolves with
 * null when the person dismisses the sheet.
 */
export const pickers = {
  pick: (options: r<PickOptions>) =>
    new Promise<string | null>((resolve) => {
      pickerSlot.show({
        ...options,
        settle: (key: string | null) => {
          pickerSlot.clear();
          resolve(key);
        },
      });
    }),
};
