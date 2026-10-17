import { countWord } from "./count-text";
import type { PhoneImport } from "./phone-import";

// What the first run says about the import onto the phone (FTUE08, FTUE11),
// from `usePhoneImports()` (phone-import.ts): the counts and the phase are
// that model's; this is how a screen words them.

/** "312 conversations received · 120 chats ready", or nothing before anything arrives. */
export function countsText(app: r<PhoneImport>): string {
  return app.counts.join(" · ");
}

/** The share of the chats made, "73%"; null while the share is not known and the bar is indeterminate. */
export function shareText(app: r<PhoneImport>): string | null {
  return app.fraction === null || app.done
    ? null
    : `${String(Math.floor(app.fraction * 100))}%`;
}

/** The chats made across every linked app. */
export function chatsMade(apps: readonly r<PhoneImport>[]): number {
  return apps.reduce((sum: number, app: r<PhoneImport>) => sum + app.chats, 0);
}

/** "185 chats imported", or the line that says the first of them are still arriving. */
export function importedChatsText(chats: number): string {
  if (chats === 0) return "Your chats are still arriving";
  return `${countWord(chats, "chat", "chats")} imported`;
}
