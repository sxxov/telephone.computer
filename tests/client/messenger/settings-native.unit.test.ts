import { expect, test } from "bun:test";
import "./ui.support";
import { call } from "./space-native.support";
import { feature } from "./chats.support";
import { signInProviders } from "../../../packages/client/messenger/src/features/account/settings-text";
import { loadConfirmationMessage } from "../../../packages/client/messenger/src/features/billing/deletion-note";
import { DELETION_MESSAGE } from "../../../packages/client/messenger/src/features/account/deletion";
import { confirmDialogProps } from "../../../packages/client/messenger/src/ui/form/confirm";
import type { Confirmation } from "../../../packages/client/messenger/src/ui/form/confirm";
import {
  deletionQuestion,
  revokeQuestion,
  signOutQuestion,
  unlinkQuestion,
} from "../../../packages/client/messenger/src/features/account/components/settings/questions";
import {
  signInSheetStep,
  SIGN_IN_ROUTE,
  SIGN_IN_SHEET,
} from "../../../packages/client/messenger/src/features/account/components/settings/sign-in-sheet";
import { systemRow } from "../../../packages/client/messenger/src/features/account/components/settings/system-notifications";
import {
  draw,
  nodes,
  pressable,
  text,
  useThemeKind,
  type ThemeKind,
} from "./ui.support";

// What Settings asks and answers around its native list (C132): the questions
// its confirmations put to the person, the system's notification permission,
// and the sign-in sheet. Each question is shown by `ConfirmHost` through
// `confirmDialogProps`, which every test here reads as the dialog's props.

// Loaded here, after the mocked native modules are in place (it needs React Native's `Linking` and Sentry).
const { openSystemSettings } =
  await import("../../../packages/client/messenger/src/lib/platform/settings");
const noop = () => undefined;
const SignInSheet = await feature(
  "account/components/settings/SignInSheet.tsx",
  "SignInSheet",
);

/** The native dialog's props for a question, with what closing it and typing in it did. */
function asked(question: r<Confirmation>, typed = "") {
  const calls: string[] = [];
  const props = confirmDialogProps(question, typed, {
    onText: (value: string) => calls.push(`text ${value}`),
    close: () => calls.push("close"),
  });
  return { calls, props };
}

test("unlinking an app asks first: the sheet names it and what leaves this phone, and Unlink is destructive and closes before it runs", () => {
  const unlinked: string[] = [];
  const { calls, props } = asked(
    unlinkQuestion("Instagram", () => unlinked.push("Instagram")),
  );
  expect(props).toMatchObject({ visible: true, title: "Unlink Instagram?" });
  expect(props.message).toContain("this phone erases its chats and sign-in");
  expect(props.message).toContain("Your memories stay");
  expect(props.actions.map((action) => [action.label, action.tone])).toEqual([
    ["Unlink", "destructive"],
  ]);
  expect(unlinked).toEqual([]);
  props.actions[0]?.onPress();
  // The dialog closes first; then the unlink runs.
  expect(calls).toEqual(["close"]);
  expect(unlinked).toEqual(["Instagram"]);
  props.onCancel();
  expect(calls).toEqual(["close", "close"]);
  expect(unlinked).toEqual(["Instagram"]);
});

test("revoking a phone asks first: the title names that phone, and Revoke is destructive", () => {
  const revoked: string[] = [];
  const { props } = asked(
    revokeQuestion("Revoke iPhone 17?", () => revoked.push("iphone")),
  );
  expect(props.title).toBe("Revoke iPhone 17?");
  expect(props.message).toBe("It will be signed out of your account.");
  expect(props.actions.map((action) => [action.label, action.tone])).toEqual([
    ["Revoke", "destructive"],
  ]);
  props.actions[0]?.onPress();
  expect(revoked).toEqual(["iphone"]);
});

test("deleting the account asks with the message that was just read: what is erased, then what the person's store subscription needs, and confirms with each provider", async () => {
  const reads: string[] = [];
  const confirmed: string[] = [];
  // Building the inputs reads nothing: the message is read as the question is asked.
  expect(reads).toEqual([]);
  const subscribed = await deletionQuestion({
    providers: ["apple", "google"],
    // The P3-22 loader, with an App Store subscriber on the server.
    loadMessage: () =>
      loadConfirmationMessage({
        read: () => {
          reads.push("read");
          return Promise.resolve([{ store: "app_store", state: "active" }]);
        },
        platform: "ios",
        report: noop,
      }),
    confirm: (provider: string) => confirmed.push(provider),
  });
  expect(reads).toEqual(["read"]);
  const { calls, props } = asked(subscribed);
  expect(props.title).toBe("Delete account?");
  expect(props.message).toContain(DELETION_MESSAGE);
  expect(props.message).toContain("cancel it in Settings");
  expect(props.actions.map((action) => [action.label, action.tone])).toEqual([
    ["Confirm with Apple", "destructive"],
    ["Confirm with Google", "destructive"],
  ]);
  props.actions[1]?.onPress();
  expect(calls).toEqual(["close"]);
  expect(confirmed).toEqual(["google"]);
  // There is no password step.
  expect(`${props.title} ${props.message}`.toLowerCase()).not.toContain(
    "password",
  );
  // Without a subscription to mention, the message is the plain one, read again each time.
  const plain = await deletionQuestion({
    providers: ["apple"],
    loadMessage: () =>
      loadConfirmationMessage({
        read: () => Promise.resolve([]),
        platform: "ios",
        report: noop,
      }),
    confirm: noop,
  });
  expect(asked(plain).props.message).toBe(DELETION_MESSAGE);
});

test("deleting the account offers a confirmation for each provider that signs it in, and no other", async () => {
  const phone = ["apple", "google"] as const;
  const confirmed: string[] = [];
  const question = (linked: readonly ("apple" | "google")[]) =>
    deletionQuestion({
      providers: signInProviders(linked, phone),
      loadMessage: () => Promise.resolve(DELETION_MESSAGE),
      confirm: (provider: string) => confirmed.push(provider),
    });
  const labels = (props: r<ReturnType<typeof asked>["props"]>) =>
    props.actions.map((action) => [action.label, action.tone]);
  // Signed in with one provider: one action, even though the phone could use both.
  const apple = asked(await question(["apple"]));
  expect(labels(apple.props)).toEqual([["Confirm with Apple", "destructive"]]);
  apple.props.actions[0]?.onPress();
  const google = asked(await question(["google"]));
  expect(labels(google.props)).toEqual([
    ["Confirm with Google", "destructive"],
  ]);
  google.props.actions[0]?.onPress();
  expect(confirmed).toEqual(["apple", "google"]);
  // Linked to both: both, and each runs its own provider's prompt.
  const both = asked(await question(["apple", "google"]));
  expect(labels(both.props)).toEqual([
    ["Confirm with Apple", "destructive"],
    ["Confirm with Google", "destructive"],
  ]);
  both.props.actions[1]?.onPress();
  expect(confirmed).toEqual(["apple", "google", "google"]);
  // An older API that does not say: the phone's providers, as before.
  expect(labels(asked(await question([])).props)).toEqual([
    ["Confirm with Apple", "destructive"],
    ["Confirm with Google", "destructive"],
  ]);
});

test("a build that can confirm with no provider says so and offers only Cancel, without reading anything", async () => {
  let reads = 0;
  const question = await deletionQuestion({
    providers: [],
    loadMessage: () => {
      reads += 1;
      return Promise.resolve("never shown");
    },
    confirm: noop,
  });
  const { props } = asked(question);
  expect(props.message).toContain("cannot be deleted here");
  expect(props.actions).toEqual([]);
  expect(reads).toBe(0);
});

test("the iOS notifications row asks while the app has never asked, and otherwise shows the permission as it stands", () => {
  expect(systemRow(undefined)).toEqual({ ask: false, value: null });
  expect(systemRow(null)).toEqual({ ask: false, value: null });
  expect(systemRow("not_determined")).toEqual({ ask: true, value: null });
  expect(systemRow("denied")).toEqual({ ask: false, value: "Off" });
  for (const allowed of ["granted", "provisional", "ephemeral"] as const)
    expect(systemRow(allowed)).toEqual({ ask: false, value: "On" });
});

test("signing out asks first: the sheet says the chats stay on this phone, and Sign out is destructive", () => {
  const signedOut: string[] = [];
  const { calls, props } = asked(signOutQuestion(() => signedOut.push("out")));
  expect(props).toMatchObject({
    title: "Sign out?",
    message: "Your chats stay on this phone.",
  });
  expect(props.actions.map((action) => [action.label, action.tone])).toEqual([
    ["Sign out", "destructive"],
  ]);
  props.onCancel();
  expect(signedOut).toEqual([]);
  props.actions[0]?.onPress();
  expect(calls).toEqual(["close", "close"]);
  expect(signedOut).toEqual(["out"]);
});

test("the row opens this app's page in the system's settings, and reports a page that would not open", async () => {
  const opened: string[] = [];
  const reported: unknown[] = [];
  openSystemSettings(
    {
      openSettings: () => {
        opened.push("settings");
        return Promise.resolve();
      },
    },
    (error: unknown) => reported.push(error),
  );
  const failure = new Error("no settings");
  openSystemSettings(
    {
      openSettings: () => {
        opened.push("again");
        return Promise.reject(failure);
      },
    },
    (error: unknown) => reported.push(error),
  );
  await Promise.resolve();
  await Promise.resolve();
  expect(opened).toEqual(["settings", "again"]);
  expect(reported).toEqual([failure]);
});

test("signing in from Settings is a native sheet over it, half height or full with a grabber, not the first run", () => {
  expect(SIGN_IN_ROUTE).toBe("/settings/sign-in");
  expect(SIGN_IN_SHEET).toMatchObject({
    title: "Sign In",
    presentation: "formSheet",
    sheetAllowedDetents: [0.5, 1],
    sheetGrabberVisible: true,
  });
  // It closes once signed in, stays for a cancelled prompt, and says why a sign-in failed.
  expect(signInSheetStep({ kind: "done" })).toEqual({ kind: "close" });
  expect(signInSheetStep({ kind: "done", name: "Aisha" })).toEqual({
    kind: "close",
  });
  expect(signInSheetStep({ kind: "cancelled" })).toEqual({ kind: "stay" });
  expect(signInSheetStep({ kind: "failed", code: "INVALID_TOKEN" })).toEqual({
    kind: "failed",
    message: "That sign-in could not be verified. Try again.",
  });
  expect(signInSheetStep({ kind: "failed", code: "boom" })).toEqual({
    kind: "failed",
    message: "Could not sign in.",
  });
});

test("the sign-in sheet offers each provider's own button, and waits while a sign-in runs", () => {
  const kinds: ThemeKind[] = ["ios", "android"];
  for (const kind of kinds) {
    useThemeKind(kind);
    const chosen: string[] = [];
    const draws = (
      extra: r<Record<string, unknown>> = {},
      providers = { apple: true, google: true },
    ) =>
      draw(SignInSheet, {
        providers,
        signingIn: false,
        onChoose: (provider: string) => chosen.push(provider),
        ...extra,
      });
    const tree = draws();
    expect(text(tree)).toContain("Sign in to create Spaces");
    const [apple] = nodes(tree, "AppleAuthenticationButton");
    call(apple!);
    call(pressable(tree, "Continue with Google"));
    expect(chosen).toEqual(["apple", "google"]);
    // Where Apple's sign-in does not exist there is no button for it, and a missing Google is said.
    const android = draws({}, { apple: false, google: false });
    expect(nodes(android, "AppleAuthenticationButton")).toHaveLength(0);
    expect(text(android)).toContain("Google is not available in this build.");
    // While it runs the buttons wait.
    const busy = draws({ signingIn: true });
    expect(
      nodes(busy, "AppleAuthenticationButton")[0]?.props.onPress,
    ).toBeDefined();
    expect(pressable(busy, "Continue with Google").props.disabled).toBe(true);
    expect(text(busy)).toContain("Signing in…");
  }
});
