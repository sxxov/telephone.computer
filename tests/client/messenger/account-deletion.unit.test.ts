import { expect, test } from "bun:test";
import { DeleteAccount } from "@common/contracts/http/account";
import type { SourceNetwork } from "@common/contracts/source";
import { ArkErrors } from "arktype";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import type { NativeSignIn } from "../../../packages/client/messenger/src/auth/providers";
import { loadConfirmationMessage } from "../../../packages/client/messenger/src/features/billing/deletion-note";
import {
  confirmAndDeleteAccount,
  deletionErrorText,
  DELETION_MESSAGE,
  deletionMessage,
  DELETION_TITLE,
  deletionText,
  type DeleteOutcome,
} from "../../../packages/client/messenger/src/features/account/deletion";
import { ORIGIN, scriptedClient } from "./api.support";

// The app's account deletion (P3-15, C126): the call confirms with a fresh identity token of the
// provider the user signed in with, and the phone forgets its session, installation id and caches
// only once the server deleted the account.

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

type NativeAnswer = Awaited<ReturnType<NativeSignIn>>;

// The fresh token of the provider's prompt, with the nonce it carries.
const confirmation = {
  provider: "google",
  idToken: "synthetic.google.identity.token",
  nonce: "synthetic-nonce-of-43-characters-0123456789ab",
} as const;
const prompted: NativeAnswer = {
  kind: "token",
  token: confirmation.idToken,
  nonce: confirmation.nonce,
};

/** Deletes the account after the user confirmed with the Google prompt, which answers `answer`. */
function deleteAccount(
  client: Parameters<typeof confirmAndDeleteAccount>[0],
  local: Parameters<typeof confirmAndDeleteAccount>[3],
  answer: r<NativeAnswer> = prompted,
) {
  return confirmAndDeleteAccount(client, "google", async () => answer, local);
}

function forgetting(
  options: {
    unerased?: readonly SourceNetwork[];
    databaseErased?: boolean;
  } = {},
) {
  const forgotten: string[] = [];
  const mark = (name: string) => async () => {
    forgotten.push(name);
  };
  return {
    forgotten,
    local: {
      forgetSession: mark("session"),
      forgetInstallation: mark("installation"),
      clearCaches: mark("caches"),
      eraseConnectors: async () => {
        forgotten.push("connectors");
        return options.unerased ?? [];
      },
      eraseDatabase: async () => {
        forgotten.push("database");
        return options.databaseErased ?? true;
      },
    },
  };
}

test("a confirmed deletion sends the provider token once and the phone forgets the account", async () => {
  const { client, sent } = scriptedClient(() => json({ kind: "deleted" }));
  const { forgotten, local } = forgetting();
  expect(await deleteAccount(client, local)).toBe("deleted");
  // The session goes first, then the connectors are erased, then the local
  // database is deleted, and the caches are cleared last so the screens read
  // the erased phone.
  expect(forgotten.slice(0, 2).sort()).toEqual(["installation", "session"]);
  expect(forgotten.slice(2)).toEqual(["connectors", "database", "caches"]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toEqual({
    url: `${ORIGIN}/v2/me`,
    method: "DELETE",
    body: JSON.stringify(confirmation),
  });
  // The body is the contract's request, which is strict.
  expect(DeleteAccount(JSON.parse(sent[0]?.body ?? "null"))).not.toBeInstanceOf(
    ArkErrors,
  );
  // An account that was already deleted reads the same way.
  const again = scriptedClient(() => json({ kind: "existing" }));
  expect(await deleteAccount(again.client, local)).toBe("deleted");
});

const everyStep = [
  "caches",
  "connectors",
  "database",
  "installation",
  "session",
];

test("an account deleted while a step could not be erased says so, and the other steps still ran", async () => {
  const failures = [
    { unerased: ["instagram"] as const },
    { databaseErased: false },
    { unerased: ["whatsapp", "instagram"] as const, databaseErased: false },
  ];
  for (const failure of failures) {
    const { client } = scriptedClient(() => json({ kind: "deleted" }));
    const { forgotten, local } = forgetting(failure);
    const outcome = await deleteAccount(client, local);
    expect(outcome).toBe("deleted_unerased");
    // A failed step does not stop the rest, and the words name what remains.
    expect([...forgotten].sort()).toEqual(everyStep);
    expect(deletionText(outcome)).toContain("linked chats, drafts or filters");
  }
});

test("a refused confirmation, too many attempts and an ended session forget nothing", async () => {
  const answers = [
    json({ kind: "confirmation_refused" }, 403),
    json({ kind: "too_many_attempts", retryAfterSeconds: 900 }, 429),
    json({ kind: "unauthenticated" }, 401),
  ];
  const { client } = scriptedClient(() => answers.shift()!);
  const { forgotten, local } = forgetting();
  const outcomes: DeleteOutcome[] = [];
  for (let index = 0; index < 3; index++)
    outcomes.push(await deleteAccount(client, local));
  expect(outcomes).toEqual([
    "confirmation_refused",
    "too_many_attempts",
    "signed_out",
  ]);
  expect(forgotten).toEqual([]);
  const [refused, throttled, ended] = outcomes.map(deletionText);
  // A refusal says the sign-in was not the account's; nothing mentions a password any more.
  expect(refused).toContain("not the account you signed in with");
  expect(refused).toContain("Nothing was deleted");
  expect(throttled).toContain("Nothing was deleted");
  expect(ended).toBe(
    "Your session ended. Sign in again to delete your account.",
  );
  for (const text of outcomes.map(deletionText))
    expect(text.toLowerCase()).not.toContain("password");
});

test("an answer the app cannot read, an old app and a confirmation the contract refuses fail without forgetting", async () => {
  const { forgotten, local } = forgetting();
  const newer = scriptedClient(() => json({ kind: "queued_for_review" }));
  expect(
    await deleteAccount(newer.client, local).catch((error: unknown) => error),
  ).toBeInstanceOf(ApiError);
  const old = scriptedClient(() =>
    json({ kind: "upgrade_required", minVersion: "2.0.0" }, 426),
  );
  const upgrade = await deleteAccount(old.client, local).catch(
    (error: unknown) => error,
  );
  expect(deletionErrorText(upgrade)).toBe(
    "Update the app to delete your account.",
  );
  // A token the contract refuses (empty) never reaches the network.
  const empty = await deleteAccount(newer.client, local, {
    ...prompted,
    token: "",
  }).catch((error: unknown) => error);
  expect(deletionErrorText(empty)).toContain("could not be used to confirm");
  expect(newer.sent).toHaveLength(1);
  expect(deletionErrorText(new Error("offline"))).toBe(
    "Could not reach the account service. Nothing was deleted. Try again.",
  );
  expect(forgotten).toEqual([]);
});

function fakeNative(answers: readonly NativeAnswer[]) {
  const asked: string[] = [];
  const queue = [...answers];
  const native: NativeSignIn = async (provider) => {
    asked.push(provider);
    const answer = queue.shift();
    if (answer === undefined) throw new Error("No scripted native answer");
    return answer;
  };
  return { native, asked };
}

test("the provider the user taps is asked again, and its fresh token confirms the deletion", async () => {
  const { client, sent } = scriptedClient(() => json({ kind: "deleted" }));
  const { forgotten, local } = forgetting();
  const { native, asked } = fakeNative([
    {
      kind: "token",
      token: "synthetic.apple.identity.token",
      nonce: "synthetic-apple-nonce-of-43-characters-0123456",
    },
  ]);
  expect(await confirmAndDeleteAccount(client, "apple", native, local)).toBe(
    "deleted",
  );
  expect(asked).toEqual(["apple"]);
  expect(JSON.parse(sent[0]?.body ?? "null")).toEqual({
    provider: "apple",
    idToken: "synthetic.apple.identity.token",
    nonce: "synthetic-apple-nonce-of-43-characters-0123456",
  });
  expect(forgotten.sort()).toEqual(everyStep);
});

test("a cancelled or unavailable prompt sends nothing and changes nothing", async () => {
  const { client, sent } = scriptedClient(() => json({ kind: "deleted" }));
  const { forgotten, local } = forgetting();
  const { native } = fakeNative([
    { kind: "cancelled" },
    { kind: "unavailable" },
  ]);
  const cancelled = await confirmAndDeleteAccount(
    client,
    "google",
    native,
    local,
  );
  const unavailable = await confirmAndDeleteAccount(
    client,
    "apple",
    native,
    local,
  );
  expect([cancelled, unavailable]).toEqual([
    "confirmation_cancelled",
    "confirmation_unavailable",
  ]);
  expect(sent).toEqual([]);
  expect(forgotten).toEqual([]);
  expect(deletionText(cancelled)).toBe("Not confirmed. Nothing was deleted.");
  expect(deletionText(unavailable)).toContain("not available on this phone");
});

test("a native prompt that fails unexpectedly fails the deletion without sending", async () => {
  const { client, sent } = scriptedClient(() => json({ kind: "deleted" }));
  const { forgotten, local } = forgetting();
  const failing: NativeSignIn = async () => {
    throw new Error("The native prompt failed");
  };
  await expect(
    confirmAndDeleteAccount(client, "google", failing, local),
  ).rejects.toThrow("The native prompt failed");
  expect(sent).toEqual([]);
  expect(forgotten).toEqual([]);
});

test("the confirmation names what is erased and that it cannot be undone", () => {
  expect(DELETION_TITLE).toBe("Delete account?");
  expect(DELETION_MESSAGE).toBe(
    "Your account and the memories you own will be erased. This can't be undone.",
  );
  expect(deletionText(undefined)).toBe("");
  expect(deletionText("deleted")).toBe("");
});

test("a note about store subscriptions follows what is erased, and no note leaves the message as it was", () => {
  expect(deletionMessage("")).toBe(DELETION_MESSAGE);
  expect(deletionMessage("Cancel it in Settings.")).toBe(
    `${DELETION_MESSAGE}\n\nCancel it in Settings.`,
  );
});

test("the confirmation reads the store subscriptions when it is asked for, never before, and again each time", async () => {
  const reads: string[] = [];
  const deps = (
    list: readonly { store: "app_store" | "google_play"; state: "active" }[],
  ) => ({
    read: () => {
      reads.push("read");
      return Promise.resolve(list);
    },
    platform: "ios" as const,
    report: () => reads.push("report"),
  });
  const apple = deps([{ store: "app_store", state: "active" }]);
  // Building the loader's inputs asks the server nothing.
  expect(reads).toEqual([]);
  const message = await loadConfirmationMessage(apple);
  expect(message).toContain(DELETION_MESSAGE);
  expect(message).toContain("cancel it in Settings");
  expect(reads).toEqual(["read"]);
  await loadConfirmationMessage(apple);
  expect(reads).toEqual(["read", "read"]);
  // No subscription to mention leaves the message as it was.
  expect(await loadConfirmationMessage(deps([]))).toBe(DELETION_MESSAGE);
});

test("a subscriptions read that fails is reported, and the confirmation still carries the words for the phone's own store", async () => {
  const reports: unknown[] = [];
  const down = new Error("offline");
  const failing = (platform: "ios" | "android") => ({
    read: () => Promise.reject(down),
    platform,
    report: (error: unknown) => reports.push(error),
  });
  const ios = await loadConfirmationMessage(failing("ios"));
  expect(ios).toContain(DELETION_MESSAGE);
  expect(ios).toContain("cancel it in Settings");
  // An Android phone cannot hold an App Store subscription, so it has nothing to add.
  expect(await loadConfirmationMessage(failing("android"))).toBe(
    DELETION_MESSAGE,
  );
  expect(reports).toEqual([down, down]);
});
