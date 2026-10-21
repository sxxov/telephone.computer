import type { IconName } from "../../ui/icons";
import type { AttachChoice } from "./attachment";

/** The words and glyph of each thing the person can attach, in the menu's order. */
const CHOICES: readonly {
  choice: AttachChoice;
  label: string;
  icon: IconName;
}[] = [
  { choice: "photo", label: "Photo", icon: "photo" },
  { choice: "file", label: "File", icon: "document" },
  { choice: "location", label: "Location", icon: "location" },
];

/** The menu's items for the kinds of attachment the chat takes (M8, M15). */
export function attachItems(choices: readonly AttachChoice[]) {
  return CHOICES.filter(({ choice }) => choices.includes(choice)).map(
    ({ choice, label, icon }) => ({ key: choice, label, icon }),
  );
}

/** The choice a menu item stands for; null for a key that is none (the menu only gives back its own). */
export function choiceOf(key: string): AttachChoice | null {
  return CHOICES.find(({ choice }) => choice === key)?.choice ?? null;
}
