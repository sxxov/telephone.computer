import { expect, test } from "bun:test";
import {
  availableProviders,
  confirmWithText,
  joinText,
  linkedCaption,
  previewCaption,
  signedInText,
  spaceSubtitle,
} from "../../../packages/client/messenger/src/features/account/settings-text";

// The words of the Settings screen (UI-09, ui.md 3.10).

test("the profile line names the provider only where this phone can use just one", () => {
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

test("joining says nothing when it worked, and why when it did not", () => {
  expect(joinText(undefined)).toBe("");
  expect(joinText("joined")).toBe("");
  expect(joinText("existing")).toBe("");
  expect(joinText("invalid_invitation")).toBe(
    "This code is not for your account, or it has expired.",
  );
  expect(joinText("capacity_exhausted")).toBe(
    "The Space service is busy. Try again shortly.",
  );
  expect(joinText("seat_limit")).toBe(
    "This Space is full. Ask its owner to make room or upgrade the plan.",
  );
});
