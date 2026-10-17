import { expect, test } from "bun:test";
import "./ui.support";
import { call } from "./space-native.support";
import { feature } from "./chats.support";
import { loadConfirmationMessage } from "../../../packages/client/messenger/src/features/billing/deletion-note";
import { DELETION_MESSAGE } from "../../../packages/client/messenger/src/features/account/deletion";
import { confirmDialogProps } from "../../../packages/client/messenger/src/features/groups/components/form/confirm";
import type { Confirmation } from "../../../packages/client/messenger/src/features/groups/components/form/confirm";
import {
  deletionQuestion,
  joinPrompt,
  revokeQuestion,
  signOutQuestion,
  unlinkQuestion,
} from "../../../packages/client/messenger/src/features/account/components/settings/questions";
import {
  signInSheetStep,
  SIGN_IN_ROUTE,
  SIGN_IN_SHEET,
} from "../../../packages/client/messenger/src/features/account/components/settings/sign-in-sheet";
import {
  openSystemSettings,
  systemRow,
} from "../../../packages/client/messenger/src/features/account/components/settings/system-notifications";
import {
  JOIN_FAILED_TITLE,
  joinFailure,
} from "../../../packages/client/messenger/src/features/account/components/settings/join";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import {
  tellOutcome,
  type ActionPresenter,
} from "../../../packages/client/messenger/src/features/groups/components/form/actions";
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

test("joining a Space asks for the invitation code in an alert with a field, and joins with the code as typed, trimmed; an empty code joins nothing", () => {
  const joined: string[] = [];
  const question = joinPrompt((code: string) => joined.push(code));
  const empty = asked(question, "");
  expect(empty.props).toMatchObject({
    title: "Join a Space",
    message: "Enter the invitation code a member sent you.",
    field: { label: "Invitation code", value: "", autoCapitalize: "none" },
  });
  expect(empty.props.actions.map((action) => action.label)).toEqual(["Join"]);
  empty.props.actions[0]?.onPress();
  expect(joined).toEqual([]);
  const typed = asked(question, "  K7Q2 ");
  expect(typed.props.field?.value).toBe("  K7Q2 ");
  typed.props.field?.onChangeText("K7Q3");
  expect(typed.calls).toEqual(["text K7Q3"]);
  typed.props.actions[0]?.onPress();
  expect(joined).toEqual(["K7Q2"]);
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

test("a code that did not work is told in an alert of its own, with the reason, and a join that worked says nothing", () => {
  const alerts: { title: string; message: string | undefined }[] = [];
  const presenter: ActionPresenter = {
    sheet: () => undefined,
    alert: (title, _buttons, message) => alerts.push({ title, message }),
    share: () => undefined,
  };
  const tell = (reason: string | null) => {
    if (reason !== null) tellOutcome(presenter, JOIN_FAILED_TITLE, reason);
  };
  expect(JOIN_FAILED_TITLE).toBe("Couldn't join this Space");
  expect(joinFailure({ kind: "joined" })).toBeNull();
  expect(joinFailure({ kind: "existing" })).toBeNull();
  tell(joinFailure({ kind: "joined" }));
  expect(alerts).toEqual([]);
  // The server's refusals, each in its own words.
  expect(joinFailure({ kind: "invalid_invitation" })).toBe(
    "This code is not for your account, or it has expired.",
  );
  expect(joinFailure({ kind: "capacity_exhausted" })).toBe(
    "The Space service is busy. Try again shortly.",
  );
  expect(joinFailure({ kind: "seat_limit" })).toContain("This Space is full");
  tell(joinFailure({ kind: "invalid_invitation" }));
  // A request that failed outright is a reason too.
  tell(joinFailure({ error: new ApiError("invalid_request", 400) }));
  tell(joinFailure({ error: new Error("offline") }));
  expect(alerts).toEqual([
    {
      title: "Couldn't join this Space",
      message: "This code is not for your account, or it has expired.",
    },
    {
      title: "Couldn't join this Space",
      message: "Check what you entered and try again.",
    },
    {
      title: "Couldn't join this Space",
      message: "Could not reach the Space service. Try again.",
    },
  ]);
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
