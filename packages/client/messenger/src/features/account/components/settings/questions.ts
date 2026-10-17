import type { AuthProvider } from "@common/contracts/http/auth";
import type { Confirmation } from "../../../groups/components/form/confirm";
import { DELETION_TITLE } from "../../deletion";
import { REVOKE_MESSAGE } from "../../devices";
import {
  confirmWithText,
  NO_CONFIRMATION_TEXT,
  unlinkMessage,
} from "../../settings-text";

/** The question before signing out: the session ends on this phone, and what is linked here stays. */
export function signOutQuestion(run: () => void): Confirmation {
  return {
    title: "Sign out?",
    message: "Your chats stay on this phone.",
    actions: [{ label: "Sign out", tone: "destructive", run }],
  };
}

/** The question before a linked app is unlinked: its chats and sign-in leave this phone. */
export function unlinkQuestion(name: string, run: () => void): Confirmation {
  return {
    title: `Unlink ${name}?`,
    message: unlinkMessage(name),
    actions: [{ label: "Unlink", tone: "destructive", run }],
  };
}

/** The question before a device is revoked; `title` is the one the device's own words give ("Revoke iPhone 17?"). */
export function revokeQuestion(title: string, run: () => void): Confirmation {
  return {
    title,
    message: REVOKE_MESSAGE,
    actions: [{ label: "Revoke", tone: "destructive", run }],
  };
}

/**
 * The prompt that asks for the invitation code a member sent. An empty code
 * joins nothing: the prompt cannot switch its button off while the field is
 * empty, so the action ignores it.
 */
export function joinPrompt(join: (code: string) => void): Confirmation {
  return {
    title: "Join a Space",
    message: "Enter the invitation code a member sent you.",
    field: { label: "Invitation code", autoCapitalize: "none" },
    actions: [
      {
        label: "Join",
        run: (code: string) => {
          if (code.trim() !== "") join(code.trim());
        },
      },
    ],
  };
}

type DeletionAsk = {
  /** The providers this phone can confirm with. */
  providers: readonly AuthProvider[];
  /** What the confirmation says (P3-22), read now: what is erased, and what the person's store subscriptions need. */
  loadMessage: () => Promise<string>;
  /** Deletes the account once the person confirmed with this provider. */
  confirm: (provider: AuthProvider) => void;
};

/**
 * The question before the account is deleted. Its message is read when the
 * question is asked, because what the person's store subscriptions need is
 * not known until then; a build that can confirm with no provider says so,
 * and offers nothing but Cancel. The provider's own prompt follows the
 * person's choice: a deletion is a loss, so each choice is destructive.
 */
export async function deletionQuestion(
  ask: r<DeletionAsk>,
): Promise<Confirmation> {
  if (ask.providers.length === 0)
    return {
      title: DELETION_TITLE,
      message: NO_CONFIRMATION_TEXT,
      actions: [],
    };
  return {
    title: DELETION_TITLE,
    message: await ask.loadMessage(),
    actions: ask.providers.map((provider: AuthProvider) => ({
      label: confirmWithText(provider),
      tone: "destructive" as const,
      run: () => ask.confirm(provider),
    })),
  };
}
