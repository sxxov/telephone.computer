import type { AuthProvider } from "@common/contracts/http/auth";
// The dialog service's own module: a plain module, so the factories load without the kit's views.
import type {
  ChooseOptions,
  ConfirmOptions,
} from "../../../../ui/overlays/dialogs";
import { DELETION_TITLE } from "../../deletion";
import { REVOKE_MESSAGE } from "../../devices";
import {
  confirmWithText,
  NO_CONFIRMATION_TEXT,
  unlinkMessage,
} from "../../settings-text";

/** The question before signing out: the session ends on this phone, and what is linked here stays. */
export function signOutQuestion(): ConfirmOptions {
  return {
    title: "Sign out?",
    message: "Your chats stay on this phone.",
    confirmLabel: "Sign out",
    tone: "destructive",
  };
}

/** The question before a linked app is unlinked: its chats and sign-in leave this phone. */
export function unlinkQuestion(name: string): ConfirmOptions {
  return {
    title: `Unlink ${name}?`,
    message: unlinkMessage(name),
    confirmLabel: "Unlink",
    tone: "destructive",
  };
}

/** The question before a device is revoked; `title` is the one the device's own words give ("Revoke iPhone 17?"). */
export function revokeQuestion(title: string): ConfirmOptions {
  return {
    title,
    message: REVOKE_MESSAGE,
    confirmLabel: "Revoke",
    tone: "destructive",
  };
}

type DeletionAsk = {
  /** The providers that sign this account in, which this phone can confirm with (R3-59). */
  providers: readonly AuthProvider[];
  /** What the confirmation says (P3-22), read now: what is erased, and what the person's store subscriptions need. */
  loadMessage: () => Promise<string>;
};

/**
 * The question before the account is deleted. Its message is read when the
 * question is asked, because what the person's store subscriptions need is
 * not known until then; a phone that can confirm with no provider says so,
 * and offers nothing but Cancel. Each choice confirms with one provider that
 * signs the account in, and only those (R3-59): a deletion is a loss, so each
 * is destructive. The provider's own prompt follows the person's choice.
 */
export async function deletionQuestion(
  ask: r<DeletionAsk>,
): Promise<ChooseOptions> {
  if (ask.providers.length === 0)
    return {
      title: DELETION_TITLE,
      message: NO_CONFIRMATION_TEXT,
      choices: [],
    };
  return {
    title: DELETION_TITLE,
    message: await ask.loadMessage(),
    choices: ask.providers.map((provider: AuthProvider) => ({
      key: provider,
      label: confirmWithText(provider),
      tone: "destructive" as const,
    })),
  };
}

/** The provider the person confirmed with, of those offered; null when they cancelled. */
export function chosenProvider(
  providers: readonly AuthProvider[],
  key: string | null,
): AuthProvider | null {
  return providers.find((provider: AuthProvider) => provider === key) ?? null;
}
