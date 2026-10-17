import { expect, test } from "bun:test";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import {
  decideEntry,
  firstRun,
  HOW_IT_WORKS,
  linkedChatAppsText,
  linkedState,
  pagerButton,
  pathAfter,
  pathAfterSignIn,
  reducePage,
  type EntryInput,
} from "../../../packages/client/messenger/src/features/auth/first-run";
import { requestNotificationPermission } from "../../../packages/client/messenger/src/features/auth/notification-permission";
import { profileDraft } from "../../../packages/client/messenger/src/features/auth/profile";
import { afterSignIn } from "../../../packages/client/messenger/src/features/auth/sign-in-step";

// The first run's flow state machine (UI-08): which screen follows which, when
// the app opens it, the pager, the profile draft and the permission step.

test("the first run goes welcome, how it works, about you, link apps, import, notifications, first Space, done, and then opens Chats", () => {
  const route = (path: string) => path.replace("/onboarding", "") || "/";
  const walked: string[] = [];
  let step = pathAfter("welcome");
  walked.push(route(step));
  for (const from of [
    "how-it-works",
    "about-you",
    "link-apps",
    "importing",
    "notifications",
    "first-space",
    "done",
  ] as const) {
    step = pathAfter(from);
    walked.push(step.startsWith("/onboarding") ? route(step) : step);
  }
  expect(walked).toEqual([
    "/how-it-works",
    "/about-you",
    "/link-apps",
    "/importing",
    "/notifications",
    "/first-space",
    "/done",
    "/chats",
  ]);
});

test("How It Works has three pages; the pager stays between the first and the last, and the last page's button reads Continue", () => {
  expect(HOW_IT_WORKS.map((page) => page.title)).toEqual([
    "One Inbox",
    "Memories That Help",
    "Private by Design",
  ]);
  expect(reducePage(0, { type: "next" })).toBe(1);
  expect(reducePage(2, { type: "next" })).toBe(2);
  expect(reducePage(1, { type: "goto", page: 0 })).toBe(0);
  expect(reducePage(1, { type: "goto", page: -4 })).toBe(0);
  expect(reducePage(0, { type: "goto", page: 9 })).toBe(2);
  expect(pagerButton(0)).toEqual({ label: "Next", last: false });
  expect(pagerButton(1)).toEqual({ label: "Next", last: false });
  expect(pagerButton(2)).toEqual({ label: "Continue", last: true });
  for (const page of HOW_IT_WORKS)
    expect(page.subtitle.length).toBeLessThan(90);
});

const settled: EntryInput = {
  inFirstRun: false,
  session: "present",
  account: "signed_in",
  linked: "some",
  progress: { kind: "finished" },
  linkedChecked: true,
};

test("a returning signed-in person goes straight to Chats, whatever the connectors say later", () => {
  expect(decideEntry(settled)).toEqual({ kind: "stay" });
  // Unlinking the last app in Settings does not send them back: the check ran once.
  expect(decideEntry({ ...settled, linked: "none" })).toEqual({ kind: "stay" });
  expect(
    decideEntry({
      ...settled,
      linked: "some",
      linkedChecked: false,
    }),
  ).toEqual({ kind: "stay" });
});

test("a first run left unfinished resumes on the step it was killed on, skipping none, with no connectors needed", () => {
  const killed: EntryInput = {
    ...settled,
    linked: "loading",
    linkedChecked: false,
  };
  for (const [step, path] of [
    ["how-it-works", "/onboarding/how-it-works"],
    ["about-you", "/onboarding/about-you"],
    ["link-apps", "/onboarding/link-apps"],
    ["importing", "/onboarding/importing"],
    ["notifications", "/onboarding/notifications"],
    ["first-space", "/onboarding/first-space"],
    ["done", "/onboarding/done"],
  ] as const)
    expect(
      decideEntry({ ...killed, progress: { kind: "in_progress", step } }),
    ).toEqual({ kind: "go", path });
  // A linked chat app does not end it: the record does.
  expect(
    decideEntry({
      ...killed,
      linked: "some",
      progress: { kind: "in_progress", step: "about-you" },
    }),
  ).toEqual({ kind: "go", path: "/onboarding/about-you" });
  // It resumes once: the person is on its screen, or the app already decided.
  const resumed = {
    ...killed,
    progress: { kind: "in_progress", step: "importing" } as const,
  };
  expect(decideEntry({ ...resumed, linkedChecked: true })).toEqual({
    kind: "stay",
  });
  expect(decideEntry({ ...resumed, inFirstRun: true })).toEqual({
    kind: "stay",
  });
  // A finished first run opens Chats whatever the connectors say.
  expect(
    decideEntry({ ...killed, linked: "none", progress: { kind: "finished" } }),
  ).toEqual({ kind: "stay" });
});

test("nothing is decided, and nothing is shown, until the keychain has answered and a signed-in phone's connectors are read", () => {
  const start: EntryInput = {
    inFirstRun: false,
    session: "unknown",
    account: "unknown",
    linked: "loading",
    progress: { kind: "loading" },
    linkedChecked: false,
  };
  expect(decideEntry(start)).toEqual({ kind: "wait" });
  expect(decideEntry({ ...start, session: "present" })).toEqual({
    kind: "wait",
  });
  // The first run's record is read before the connectors matter; with none kept, they decide.
  const present = { ...start, session: "present" } as const;
  expect(decideEntry({ ...present, progress: { kind: "none" } })).toEqual({
    kind: "wait",
  });
  expect(
    decideEntry({ ...present, linked: "some", progress: { kind: "none" } }),
  ).toEqual({ kind: "stay" });
  expect(decideEntry({ ...present, linked: "some" })).toEqual({ kind: "wait" });
  // A signed-out phone needs no connectors to know where it goes.
  expect(decideEntry({ ...start, session: "none" })).toEqual({
    kind: "go",
    path: "/onboarding",
  });
});

test("a build with no API, or a keychain that would not answer, opens Chats as it always did", () => {
  for (const session of ["unconfigured", "unreadable"] as const)
    expect(
      decideEntry({
        inFirstRun: false,
        session,
        account: "unknown",
        linked: "loading",
        progress: { kind: "loading" },
        linkedChecked: false,
      }),
    ).toEqual({ kind: "stay" });
});

test("signed out, from the keychain or from the API, opens the welcome screen at any time", () => {
  expect(decideEntry({ ...settled, session: "none" })).toEqual({
    kind: "go",
    path: "/onboarding",
  });
  expect(decideEntry({ ...settled, account: "signed_out" })).toEqual({
    kind: "go",
    path: "/onboarding",
  });
  // An upgrade_required account is not signed out.
  expect(decideEntry({ ...settled, account: "other" })).toEqual({
    kind: "stay",
  });
});

test("signed in with no record of a first run and no chat app linked starts it at How It Works, once, when the app starts", () => {
  const fresh: EntryInput = {
    ...settled,
    linked: "none",
    progress: { kind: "none" },
    linkedChecked: false,
  };
  expect(decideEntry(fresh)).toEqual({
    kind: "go",
    path: "/onboarding/how-it-works",
  });
  expect(decideEntry({ ...fresh, linkedChecked: true })).toEqual({
    kind: "stay",
  });
  // Connectors that could not be read say nothing about what is linked.
  expect(decideEntry({ ...fresh, linked: "failed" })).toEqual({
    kind: "stay",
  });
});

test("a screen already in the first run is never sent anywhere", () => {
  for (const input of [
    { ...settled, session: "none" as const },
    { ...settled, account: "signed_out" as const },
    {
      ...settled,
      linked: "none" as const,
      progress: { kind: "none" } as const,
      linkedChecked: false,
    },
  ])
    expect(decideEntry({ ...input, inFirstRun: true })).toEqual({
      kind: "stay",
    });
});

test("the connectors count as read once a chat app is found or every network was read without one", () => {
  expect(linkedState("loading", 0)).toBe("loading");
  expect(linkedState("failed", 0)).toBe("failed");
  expect(linkedState("ready", 0)).toBe("none");
  expect(linkedState("loading", 1)).toBe("some");
  expect(linkedState("failed", 2)).toBe("some");
});

test("a sign-in on a phone that has a chat app linked opens Chats; any other starts the first run", () => {
  expect(pathAfterSignIn(0)).toEqual({
    path: "/onboarding/how-it-works",
    finish: false,
  });
  expect(pathAfterSignIn(2)).toEqual({ path: "/chats", finish: true });
});

test("the first run is active from the welcome screen until the person opens the app, and screens hear about it", () => {
  const heard: boolean[] = [];
  const stop = firstRun.subscribe(() => heard.push(firstRun.isActive()));
  expect(firstRun.isActive()).toBe(false);
  firstRun.begin();
  firstRun.begin();
  expect(firstRun.isActive()).toBe(true);
  firstRun.finish();
  firstRun.finish();
  expect(firstRun.isActive()).toBe(false);
  stop();
  firstRun.begin();
  firstRun.finish();
  expect(heard).toEqual([true, false]);
  // Whoever keeps the first run's record hears every end, also one that never began.
  let ended = 0;
  const stopEnds = firstRun.onFinish(() => ended++);
  firstRun.finish();
  firstRun.begin();
  firstRun.finish();
  stopEnds();
  firstRun.finish();
  expect(ended).toBe(2);
  expect(firstRun.linkedChecked).toBe(false);
  firstRun.markLinkedChecked();
  expect(firstRun.linkedChecked).toBe(true);
});

test("the recap names the apps linked", () => {
  expect(linkedChatAppsText(1)).toBe("1 chat app linked");
  expect(linkedChatAppsText(3)).toBe("3 chat apps linked");
});

test("About You fills the name from the provider once, never over what was typed, and drops it at the end", () => {
  profileDraft.clear();
  profileDraft.prefill("  Aisha Rahman ", "Apple");
  expect(profileDraft.getDraft()).toEqual({
    name: "Aisha Rahman",
    source: "Apple",
    photoUri: null,
  });
  profileDraft.prefill("Someone Else", "Google");
  expect(profileDraft.getDraft().name).toBe("Aisha Rahman");
  profileDraft.setName("Aisha R");
  expect(profileDraft.getDraft()).toMatchObject({
    name: "Aisha R",
    source: null,
  });
  profileDraft.prefill("Aisha Rahman", "Apple");
  expect(profileDraft.getDraft().name).toBe("Aisha R");
  profileDraft.setName("x".repeat(AUTH_NAME_MAX_LENGTH + 30));
  expect(profileDraft.getDraft().name).toHaveLength(AUTH_NAME_MAX_LENGTH);
  profileDraft.setPhoto("file:///cache/photo.jpg");
  expect(profileDraft.getDraft().photoUri).toBe("file:///cache/photo.jpg");
  let heard = 0;
  const stop = profileDraft.subscribe(() => heard++);
  profileDraft.clear();
  stop();
  expect(heard).toBe(1);
  expect(profileDraft.getDraft()).toEqual({
    name: "",
    source: null,
    photoUri: null,
  });
  profileDraft.prefill(null, "Apple");
  profileDraft.prefill("   ", "Apple");
  expect(profileDraft.getDraft().name).toBe("");
});

function platform(os: string, version: number | string, answer = "granted") {
  const calls: string[] = [];
  return {
    calls,
    platform: {
      os,
      version,
      requestAndroid: async () => {
        calls.push("asked");
        return answer as "granted" | "denied" | "never_ask_again";
      },
    },
  };
}

test("the Nudge step asks Android 13 and later, and allows what needs no asking before", async () => {
  const granted = platform("android", 36);
  expect(await requestNotificationPermission(granted.platform)).toBe("granted");
  expect(granted.calls).toEqual(["asked"]);
  const older = platform("android", 32);
  expect(await requestNotificationPermission(older.platform)).toBe("granted");
  expect(older.calls).toEqual([]);
  const firstWithPrompt = platform("android", "33");
  await requestNotificationPermission(firstWithPrompt.platform);
  expect(firstWithPrompt.calls).toEqual(["asked"]);
});

test("a refusal, including 'never ask again', is denied; iOS has no prompt yet and says so", async () => {
  for (const answer of ["denied", "never_ask_again"])
    expect(
      await requestNotificationPermission(
        platform("android", 34, answer).platform,
      ),
    ).toBe("denied");
  const ios = platform("ios", "26.0");
  expect(await requestNotificationPermission(ios.platform)).toBe("unavailable");
  expect(ios.calls).toEqual([]);
});

test("a system call that fails is the caller's to report: it is not turned into an answer", async () => {
  const failing = {
    os: "android",
    version: 36,
    requestAndroid: async () => {
      throw new Error("permission service gone");
    },
  };
  await expect(requestNotificationPermission(failing)).rejects.toThrow(
    "permission service gone",
  );
});

test("after a sign-in the welcome screen goes on to the first run with the provider's name, or to Chats on a phone with a chat app linked", () => {
  expect(
    afterSignIn({ kind: "done", name: "Aisha Rahman" }, "apple", 0),
  ).toEqual({
    kind: "go",
    path: "/onboarding/how-it-works",
    finish: false,
    name: { value: "Aisha Rahman", source: "Apple" },
  });
  expect(afterSignIn({ kind: "done" }, "google", 0)).toEqual({
    kind: "go",
    path: "/onboarding/how-it-works",
    finish: false,
    name: null,
  });
  expect(afterSignIn({ kind: "done", name: "Aisha" }, "google", 1)).toEqual({
    kind: "go",
    path: "/chats",
    finish: true,
    name: { value: "Aisha", source: "Google" },
  });
});

test("a cancelled provider prompt changes nothing, and a failure says why in words", () => {
  expect(afterSignIn({ kind: "cancelled" }, "apple", 0)).toEqual({
    kind: "stay",
  });
  expect(
    afterSignIn({ kind: "failed", code: "unavailable" }, "google", 0),
  ).toEqual({
    kind: "failed",
    message: "Signing in with that provider is not available on this phone.",
  });
  expect(
    afterSignIn({ kind: "failed", code: "INVALID_TOKEN" }, "apple", 0),
  ).toMatchObject({
    kind: "failed",
    message: "That sign-in could not be verified. Try again.",
  });
  expect(
    afterSignIn({ kind: "failed", code: "status_500" }, "apple", 0),
  ).toEqual({
    kind: "failed",
    message: "Could not sign in.",
  });
});
