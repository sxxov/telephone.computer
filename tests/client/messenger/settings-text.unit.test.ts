import { expect, test } from "bun:test";
import {
  availableProviders,
  confirmWithText,
  linkedCaption,
  previewCaption,
  signedInText,
  signInProviders,
  spaceSubtitle,
} from "../../../packages/client/messenger/src/features/account/settings-text";

// The words of the Settings screen (UI-09, ui.md 3.10).

test("the profile line names the provider that signs the account in, and says only that when two are linked", () => {
  expect(availableProviders({ apple: true, google: false })).toEqual(["apple"]);
  expect(availableProviders({ apple: false, google: true })).toEqual([
    "google",
  ]);
  expect(availableProviders({ apple: true, google: true })).toEqual([
    "apple",
    "google",
  ]);
  expect(signedInText(["apple"])).toBe("Signed in with Apple");
  expect(signedInText(["google"])).toBe("Signed in with Google");
  expect(signedInText(["apple", "google"])).toBe("Signed in");
  expect(signedInText([])).toBe("Signed in");
  expect(confirmWithText("apple")).toBe("Confirm with Apple");
  expect(confirmWithText("google")).toBe("Confirm with Google");
});

test("the providers that sign the account in are the ones the account says, and this phone's only while it says none", () => {
  const phone = availableProviders({ apple: true, google: true });
  expect(signInProviders(["apple"], phone)).toEqual(["apple"]);
  expect(signInProviders(["google"], phone)).toEqual(["google"]);
  expect(signInProviders(["apple", "google"], phone)).toEqual([
    "apple",
    "google",
  ]);
  // A provider the account uses is offered even where this phone has no way to use it: the answer says so.
  expect(
    signInProviders(
      ["apple"],
      availableProviders({ apple: false, google: true }),
    ),
  ).toEqual(["apple"]);
  // An older API says nothing: the phone's own list stands, as it did before.
  expect(signInProviders([], phone)).toEqual(["apple", "google"]);
  expect(
    signInProviders([], availableProviders({ apple: false, google: true })),
  ).toEqual(["google"]);
  expect(signInProviders([], [])).toEqual([]);
  // The line under the name follows the same list.
  expect(signedInText(signInProviders(["google"], phone))).toBe(
    "Signed in with Google",
  );
  expect(signedInText(signInProviders([], phone))).toBe("Signed in");
});

test("the caption under the apps counts them", () => {
  expect(linkedCaption(0)).toBe(
    "No apps linked. Your logins stay on this phone.",
  );
  expect(linkedCaption(1)).toBe(
    "1 app linked. Your logins stay on this phone.",
  );
  expect(linkedCaption(3)).toBe(
    "3 apps linked. Your logins stay on this phone.",
  );
});

test("the preview caption says it is for this phone, what off means, or that the change failed", () => {
  const base =
    "Applies to this phone only. Your lock-screen settings still apply.";
  expect(previewCaption({ failed: false, previews: true })).toBe(base);
  expect(previewCaption({ failed: false, previews: undefined })).toBe(base);
  expect(previewCaption({ failed: false, previews: false })).toBe(
    `${base} Notifications say only how many messages came.`,
  );
  expect(previewCaption({ failed: true, previews: true })).toBe(
    "Could not change notifications on this phone.",
  );
});

test("a Space row says the role, the members read so far and any state that is not active", () => {
  const owner = { role: "owner", status: "active" } as const;
  expect(spaceSubtitle(owner, { count: 4, more: false })).toBe(
    "Owner · 4 members",
  );
  expect(
    spaceSubtitle(
      { role: "member", status: "active" },
      { count: 6, more: false },
    ),
  ).toBe("Member · 6 members");
  expect(spaceSubtitle(owner, { count: 1, more: false })).toBe(
    "Owner · 1 member",
  );
  // A further page of members exists: the count is a floor.
  expect(spaceSubtitle(owner, { count: 100, more: true })).toBe(
    "Owner · 100+ members",
  );
  // Before the members are read, only the role.
  expect(spaceSubtitle({ role: "admin", status: "active" }, null)).toBe(
    "Admin",
  );
  expect(
    spaceSubtitle(
      { role: "owner", status: "paused" },
      { count: 2, more: false },
    ),
  ).toBe("Owner · 2 members · Paused");
  expect(spaceSubtitle({ role: "owner", status: "provisioning" }, null)).toBe(
    "Owner · Getting ready",
  );
  expect(spaceSubtitle({ role: "owner", status: "expired" }, null)).toBe(
    "Owner · Expired",
  );
});
