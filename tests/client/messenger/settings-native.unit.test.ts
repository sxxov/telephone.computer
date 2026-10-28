import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import "./ui.support";
import {
  barButton,
  call,
  placeholderLabels,
  pressRow,
  said,
} from "./space-native.support";
import { feature } from "./chats.support";
import { signInProviders } from "../../../packages/client/messenger/src/features/account/settings-text";
import { loadConfirmationMessage } from "../../../packages/client/messenger/src/features/billing/deletion-note";
import { DELETION_MESSAGE } from "../../../packages/client/messenger/src/features/account/deletion";
import {
  dialogs,
  dialogSlot,
  type ChooseOptions,
  type ConfirmOptions,
  type DialogRequest,
} from "../../../packages/client/messenger/src/ui/overlays/dialogs";
import {
  signInSheetStep,
  SIGN_IN_ROUTE,
  SIGN_IN_SHEET,
} from "../../../packages/client/messenger/src/features/account/components/settings/sign-in-sheet";
import {
  deviceErrorText,
  deviceReadFailureText,
  revokeText,
} from "../../../packages/client/messenger/src/features/account/devices";
import {
  createElement,
  draw,
  env,
  load,
  loadSource,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// What Settings asks and answers around its native list (C132): the questions
// its confirmations put to the person, the account's hooks that feed the list
// (`settings-account.ts`: the profile at the top, the devices, the deletion),
// and the sign-in sheet's screen. A question is
// the kit's `ConfirmOptions` (the deletion's is `ChooseOptions`, one choice for
// each provider); the app's dialog service shows it, and `dialogSlot` is the
// request its host would draw, so each test reads the request on screen and
// answers it as a person would. The account's own queries and mutations are
// replaced by recorders (the way first-run-pages.unit.test.ts does it).

const noop = () => undefined;
const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
// The sign-in sheet's mutation is the app's: replaced by a recorder (as first-run-pages does).
const signIn: {
  pending: boolean;
  calls: {
    provider: string;
    options: Record<string, (value: unknown) => void>;
  }[];
} = { pending: false, calls: [] };
/** What the account's queries and mutations answer, and what they were asked to do. */
const world: {
  account: { data: unknown; isError: boolean };
  signOut: { isPending: boolean; isError: boolean };
  devices: { items: unknown[]; error: Error | null };
  revoke: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    data: unknown;
  };
  removal: { isPending: boolean; isError: boolean; error: unknown };
  message: () => Promise<string>;
  events: string[];
} = {
  account: { data: undefined, isError: false },
  signOut: { isPending: false, isError: false },
  devices: { items: [], error: null },
  revoke: { isPending: false, isError: false, error: null, data: undefined },
  removal: { isPending: false, isError: false, error: null },
  message: () => Promise.resolve("What is erased."),
  events: [],
};
await mock.module(messenger("features/account/api.ts"), () => ({
  useSignInWithProvider: () => ({
    isPending: signIn.pending,
    mutate: (
      provider: string,
      options: r<Record<string, (value: unknown) => void>>,
    ) => signIn.calls.push({ provider, options }),
  }),
  useAccount: () => ({
    ...world.account,
    refetch: () => world.events.push("refetch"),
  }),
  useSignOut: () => ({
    ...world.signOut,
    mutate: () => world.events.push("sign out"),
  }),
  useDevices: () => ({
    items: world.devices.items,
    error: world.devices.error,
    state: "ready",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: noop,
    retry: noop,
  }),
  useRevokeDevice: () => ({
    ...world.revoke,
    mutate: (device: r<{ deviceId: string }>) =>
      world.events.push(`revoke ${device.deviceId}`),
  }),
  useDeleteAccount: () => ({
    ...world.removal,
    loadConfirmationMessage: () => world.message(),
    mutate: (provider: string) => world.events.push(`delete with ${provider}`),
  }),
}));
await mock.module(messenger("auth/native-providers.ts"), () => ({
  appleSignInAvailable: true,
  googleSignInAvailable: true,
}));

const { ApiContext } =
  await import("../../../packages/client/messenger/src/api/context");

/**
 * A function of the app's source, loaded by path: the root typecheck does not
 * compile the app's TSX, which the questions, `askFirst` and the account's
 * hooks reach through the kit. Its type is written here.
 */
const fn = async <Fn>(path: string, name: string) =>
  (await loadSource(`features/account/${path}`, name)) as unknown as Fn;
type Provider = "apple" | "google";
const QUESTIONS = "components/settings/questions.ts";
const signOutQuestion = await fn<() => ConfirmOptions>(
  QUESTIONS,
  "signOutQuestion",
);
const unlinkQuestion = await fn<(name: string) => ConfirmOptions>(
  QUESTIONS,
  "unlinkQuestion",
);
const revokeQuestion = await fn<(title: string) => ConfirmOptions>(
  QUESTIONS,
  "revokeQuestion",
);
const deletionQuestion = await fn<
  (
    ask: r<{
      providers: readonly Provider[];
      loadMessage: () => Promise<string>;
    }>,
  ) => Promise<ChooseOptions>
>(QUESTIONS, "deletionQuestion");
const chosenProvider = await fn<
  (providers: readonly Provider[], key: string | null) => Provider | null
>(QUESTIONS, "chosenProvider");
const askFirst = await fn<
  (question: r<ConfirmOptions>, go: () => void) => void
>("ask.ts", "askFirst");
/** What the top of Settings is: the profile the form draws first, and the account's rows under it. */
type Top = {
  profile: {
    name: string;
    photoName?: string;
    subtitle: string;
  } | null;
  view: {
    kind: string;
    signingOut?: boolean;
    signOutFailed?: boolean;
    onRetry?: () => void;
    onSignIn?: () => void;
    onUpdate?: () => void;
  };
};
const useAccountTop = await fn<() => Top>(
  "settings-account.ts",
  "useAccountTop",
);
const useDevicesView = await fn<
  (account: unknown) => {
    read: {
      items: { title: string; lastActive: string | null; current: boolean }[];
    };
    footer: string;
    revoking: boolean;
  }
>("settings-account.ts", "useDevicesView");
const useAccountDeletion = await fn<
  (
    account: unknown,
    outcome: string | undefined,
    onOutcome: (outcome: string) => void,
  ) => { status: string; deleting: boolean; onAsk: () => void }
>("settings-account.ts", "useAccountDeletion");
const isDeleted = await fn<(outcome: string | undefined) => boolean>(
  "settings-account.ts",
  "isDeleted",
);
const FormScreen = await load("screens/FormScreen.tsx", "FormScreen");
// `ProfileHeader.pending` is the profile of an account still being read (the kit's `pendingProfile`).
const pendingProfile = (await load(
  "patterns/ProfileSkeleton.tsx",
  "pendingProfile",
)) as unknown as (
  shape: r<{ space?: boolean; actions?: number }>,
) => r<Record<string, unknown>>;
const DevicesGroup = await feature(
  "account/components/settings/DevicesGroup.tsx",
  "DevicesGroup",
);
const AccountGroup = await feature(
  "account/components/settings/AccountGroup.tsx",
  "AccountGroup",
);
const SignInSheetScreen = await feature(
  "account/screens/SignInSheetScreen.tsx",
  "SignInSheetScreen",
);

/** The request the app's dialog service is showing, as its host would draw it; null when none. */
function showing(): DialogRequest | null {
  const seen: { request: DialogRequest | null } = { request: null };
  dialogSlot.subscribe((request) => {
    seen.request = request;
  })();
  return seen.request;
}

const settle = () => new Promise<void>((done) => setTimeout(done, 0));
/** The buttons of a request: what each says, and whether it loses something. */
const buttons = (request: r<DialogRequest>) =>
  request.actions.map((action) => [action.label, action.tone]);

/**
 * Settings asks a question (`askFirst`), the person answers it, and the
 * action runs only if they went ahead. Returns the request that was on
 * screen and what ran.
 */
async function askThenAnswer(
  question: r<ConfirmOptions>,
  answer: "go ahead" | "cancel",
) {
  const ran: string[] = [];
  askFirst(question, () => ran.push("ran"));
  const request = showing();
  expect(request).not.toBeNull();
  // Nothing runs until the person has answered.
  expect(ran).toEqual([]);
  if (answer === "go ahead") request?.actions[0]?.run("");
  else request?.onCancel();
  await settle();
  expect(showing()).toBeNull();
  return { request: request!, ran };
}

/** The deletion's question put to the person, who takes the choice at this index (or cancels): the key it answers. */
async function choose(question: r<ChooseOptions>, pick: number | "cancel") {
  const answer = dialogs.choose(question);
  const request = showing()!;
  if (pick === "cancel") request.onCancel();
  else request.actions[pick]?.run("");
  return { request, key: await answer };
}

test("unlinking an app asks first: the dialog names it and what leaves this phone, Unlink is destructive, and the unlink runs only once the person goes ahead", async () => {
  const question = unlinkQuestion("Instagram");
  expect(question).toMatchObject({
    title: "Unlink Instagram?",
    confirmLabel: "Unlink",
    tone: "destructive",
  });
  const ahead = await askThenAnswer(question, "go ahead");
  expect(ahead.request).toMatchObject({
    title: "Unlink Instagram?",
    cancelLabel: "Cancel",
  });
  expect(ahead.request.message).toContain(
    "this phone erases its chats and sign-in",
  );
  expect(ahead.request.message).toContain("Your memories stay");
  expect(buttons(ahead.request)).toEqual([["Unlink", "destructive"]]);
  expect(ahead.ran).toEqual(["ran"]);
  expect((await askThenAnswer(question, "cancel")).ran).toEqual([]);
});

test("revoking a phone asks first: the title names that phone, Revoke is destructive, and the revoke runs only once the person goes ahead", async () => {
  const question = revokeQuestion("Revoke iPhone 17?");
  const ahead = await askThenAnswer(question, "go ahead");
  expect(ahead.request.title).toBe("Revoke iPhone 17?");
  expect(ahead.request.message).toBe("It will be signed out of your account.");
  expect(buttons(ahead.request)).toEqual([["Revoke", "destructive"]]);
  expect(ahead.ran).toEqual(["ran"]);
  expect((await askThenAnswer(question, "cancel")).ran).toEqual([]);
});

test("signing out asks first: the dialog says the chats stay on this phone, Sign out is destructive, and cancelling signs nobody out", async () => {
  const question = signOutQuestion();
  const cancelled = await askThenAnswer(question, "cancel");
  expect(cancelled.request).toMatchObject({
    title: "Sign out?",
    message: "Your chats stay on this phone.",
  });
  expect(buttons(cancelled.request)).toEqual([["Sign out", "destructive"]]);
  expect(cancelled.ran).toEqual([]);
  expect((await askThenAnswer(question, "go ahead")).ran).toEqual(["ran"]);
});

test("deleting the account asks with the message that was just read: what is erased, then what the person's store subscription needs, and offers a confirmation for each provider", async () => {
  const reads: string[] = [];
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
  });
  expect(reads).toEqual(["read"]);
  expect(subscribed.title).toBe("Delete account?");
  expect(subscribed.message).toContain(DELETION_MESSAGE);
  expect(subscribed.message).toContain("cancel it in Settings");
  expect(subscribed.choices).toEqual([
    { key: "apple", label: "Confirm with Apple", tone: "destructive" },
    { key: "google", label: "Confirm with Google", tone: "destructive" },
  ]);
  const { request, key } = await choose(subscribed, 1);
  expect(buttons(request)).toEqual([
    ["Confirm with Apple", "destructive"],
    ["Confirm with Google", "destructive"],
  ]);
  // The choice is the provider, and it is that provider's own prompt that follows.
  expect(key).toBe("google");
  expect(chosenProvider(["apple", "google"], key)).toBe("google");
  // There is no password step.
  expect(`${request.title} ${request.message}`.toLowerCase()).not.toContain(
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
  });
  expect(plain.message).toBe(DELETION_MESSAGE);
});

test("deleting the account offers a confirmation for each provider that signs it in, and no other", async () => {
  const phone = ["apple", "google"] as const;
  const question = (linked: readonly ("apple" | "google")[]) =>
    deletionQuestion({
      providers: signInProviders(linked, phone),
      loadMessage: () => Promise.resolve(DELETION_MESSAGE),
    });
  const offered = async (linked: readonly ("apple" | "google")[]) =>
    buttons((await choose(await question(linked), "cancel")).request);
  // Signed in with one provider: one choice, even though the phone could use both.
  expect(await offered(["apple"])).toEqual([
    ["Confirm with Apple", "destructive"],
  ]);
  expect(await offered(["google"])).toEqual([
    ["Confirm with Google", "destructive"],
  ]);
  // Linked to both: both, and each answers its own provider.
  const both = await question(["apple", "google"]);
  expect(both.choices.map((choice) => choice.key)).toEqual(["apple", "google"]);
  expect((await choose(both, 0)).key).toBe("apple");
  expect((await choose(both, 1)).key).toBe("google");
  // An older API that does not say: the phone's providers, as before.
  expect(await offered([])).toEqual([
    ["Confirm with Apple", "destructive"],
    ["Confirm with Google", "destructive"],
  ]);
  // A provider that was not offered is never taken, and cancelling takes none.
  expect(chosenProvider(["apple"], "google")).toBeNull();
  expect(chosenProvider(["apple", "google"], null)).toBeNull();
  expect((await choose(both, "cancel")).key).toBeNull();
});

test("a build that can confirm with no provider says so and offers only Cancel, without reading anything", async () => {
  let reads = 0;
  const question = await deletionQuestion({
    providers: [],
    loadMessage: () => {
      reads += 1;
      return Promise.resolve("never shown");
    },
  });
  expect(question.message).toContain("cannot be deleted here");
  expect(question.choices).toEqual([]);
  expect(reads).toBe(0);
  const { request, key } = await choose(question, "cancel");
  expect(request.actions).toEqual([]);
  expect(request.cancelLabel).toBe("Cancel");
  expect(key).toBeNull();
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
    message: "Something went wrong. Try again.",
  });
});

/** The options the sheet gave its route, merged in the order it declared them. */
const routeOptions = (tree: unknown): Record<string, unknown> =>
  Object.assign(
    {},
    ...nodes(tree, "Stack.Screen").map(
      (node: r<Node>) => node.props.options as Record<string, unknown>,
    ),
  ) as Record<string, unknown>;

test("the sign-in screen is the kit's sheet titled Sign In: a sign-in that goes through closes it, a cancelled prompt leaves it open, and a failure is told in the app's dialog", async () => {
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    env.system.os = kind;
    signIn.calls.length = 0;
    env.native.routes.length = 0;
    const tree = draw(SignInSheetScreen, {});
    // Both platforms show the title: in the sheet's own bar on iOS, under the handle on Android.
    expect(routeOptions(tree).title).toBe("Sign In");
    // On the modal surface, which the sheet screen owns (the body paints none: ui-sheets.unit.test.ts).
    expect(routeOptions(tree).contentStyle).toMatchObject({
      backgroundColor: env.theme.color.surface.modal.base,
    });
    if (kind === "android") expect(text(tree)).toContain("Sign In");
    expect(text(tree)).toContain("Sign in to create Spaces");
    call(pressable(tree, "Continue with Google"));
    expect(signIn.calls.map((sent) => sent.provider)).toEqual(["google"]);
    const { options } = signIn.calls[0]!;
    // A cancelled prompt stays: nothing is closed and nothing is said.
    options.onSuccess!({ kind: "cancelled" });
    expect(env.native.routes).toEqual([]);
    expect(showing()).toBeNull();
    // A sign-in the API refused says why, in the app's dialog, and the sheet stays.
    options.onSuccess!({ kind: "failed", code: "INVALID_TOKEN" });
    expect(showing()).toMatchObject({
      title: "Couldn't sign in",
      message: "That sign-in could not be verified. Try again.",
    });
    showing()?.onCancel();
    // So does one that threw.
    options.onError!(new Error("offline"));
    expect(showing()?.message).toBe("Something went wrong. Try again.");
    showing()?.onCancel();
    expect(env.native.routes).toEqual([]);
    // Signed in: the sheet closes, to the Settings under it.
    options.onSuccess!({ kind: "done" });
    expect(env.native.routes).toEqual(["back"]);
    expect(showing()).toBeNull();
  }
  // iOS has the bar's Close, which goes back too.
  useThemeKind("ios");
  env.system.os = "ios";
  env.native.routes.length = 0;
  const tree = draw(SignInSheetScreen, {});
  call(barButton(tree, "Close"));
  expect(env.native.routes).toEqual(["back"]);
});

/** Draws as this platform: the theme and what React Native says of the system. */
function onPlatform(kind: "ios" | "android") {
  useThemeKind(kind);
  env.system.os = kind;
}

/** Puts the account's world back: nobody known, nothing running, nothing asked. */
function reset() {
  world.account = { data: undefined, isError: false };
  world.signOut = { isPending: false, isError: false };
  world.devices = { items: [], error: null };
  world.revoke = {
    isPending: false,
    isError: false,
    error: null,
    data: undefined,
  };
  world.removal = { isPending: false, isError: false, error: null };
  world.message = () => Promise.resolve("What is erased.");
  world.events.length = 0;
  env.native.routes.length = 0;
}

/**
 * What a hook answers when a screen calls it, under the API's context as the
 * app provides it (`null`: a build with no API).
 */
function probe<Value>(use: () => Value, api: unknown = {}): Value {
  const seen: { value: Value | undefined } = { value: undefined };
  const Probe = () => {
    seen.value = use();
    return null;
  };
  draw(
    () =>
      createElement(ApiContext, {
        value: api,
        children: createElement(Probe, {}),
      }),
    {},
  );
  return seen.value!;
}

const SIGNED_IN = {
  kind: "signed_in",
  userId: "user-1",
  email: "aisha@example.com",
  name: "Aisha Rahman",
  providers: ["apple"],
};
const signedInAccount = { api: {}, userId: "user-1" };

test('an account with no name yet is headed "Your account" and its photo is the person glyph, not initials from that label', () => {
  onPlatform("android");
  reset();
  world.account.data = { ...SIGNED_IN, name: null };
  expect(probe(useAccountTop).profile).toEqual({
    name: "Your account",
    photoName: "",
    subtitle: "Signed in with Apple",
  });
});

test("the top of Settings is the signed-in person's profile: their name and how they signed in, never an email, with Sign out under it", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    reset();
    world.account.data = SIGNED_IN;
    const top = probe(useAccountTop);
    expect(top.profile).toEqual({
      name: "Aisha Rahman",
      subtitle: "Signed in with Apple",
    });
    // The kit's form draws it first: the photo (the initials until there is one), the name and how they signed in.
    const page = draw(FormScreen, {
      profile: top.profile,
      children: createElement(AccountGroup, { view: top.view }),
    });
    const words = said(page);
    for (const shown of ["Aisha Rahman", "Signed in with Apple", "AR"])
      expect(words).toContain(shown);
    expect(words).not.toContain("@");
    expect(words.indexOf("Aisha Rahman")).toBeLessThan(
      words.indexOf("Sign out"),
    );
    // No name yet: the account is called what it is.
    world.account.data = { ...SIGNED_IN, name: null };
    expect(probe(useAccountTop).profile?.name).toBe("Your account");
    // How it signed in: with one provider, that one; with two, or when the API does not say (this build's two), only that they are in.
    const subtitleOf = (providers: readonly string[]) => {
      world.account.data = { ...SIGNED_IN, providers };
      return probe(useAccountTop).profile?.subtitle;
    };
    expect(subtitleOf(["google"])).toBe("Signed in with Google");
    expect(subtitleOf(["apple", "google"])).toBe("Signed in");
    expect(subtitleOf([])).toBe("Signed in");
  }
});

test("Sign out asks first, and only going ahead signs out; the row waits and the footer says when the API did not answer", async () => {
  onPlatform("ios");
  reset();
  world.account.data = SIGNED_IN;
  const press = () =>
    pressRow(
      draw(AccountGroup, { view: probe(useAccountTop).view }),
      "Sign out",
    );
  press();
  expect(showing()).toMatchObject({ title: "Sign out?" });
  showing()?.onCancel();
  await settle();
  expect(world.events).toEqual([]);
  press();
  showing()?.actions[0]?.run("");
  await settle();
  expect(world.events).toEqual(["sign out"]);
  world.signOut = { isPending: true, isError: false };
  expect(probe(useAccountTop).view).toMatchObject({
    kind: "signed_in",
    signingOut: true,
  });
  world.signOut = { isPending: false, isError: true };
  expect(probe(useAccountTop).view).toMatchObject({ signOutFailed: true });
});

test("while the account is read the form holds the profile's place with its placeholder, and the profile replaces it", () => {
  for (const kind of ["ios", "android"] as const) {
    onPlatform(kind);
    reset();
    const reading = draw(FormScreen, {
      profile: pendingProfile({}),
      children: null,
    });
    // The placeholder is the shimmering face and its two lines: no words, nothing that says it is reading.
    expect(placeholderLabels(reading)).toContain("Loading");
    expect(said(reading)).not.toContain("Checking your account");
    // Once the profile is given it is drawn, and the placeholder goes.
    const profile = { name: "Aisha Rahman", subtitle: "Signed in with Apple" };
    const read = draw(FormScreen, {
      profile,
      children: null,
    });
    expect(said(read)).toContain("Aisha Rahman");
    expect(placeholderLabels(read)).toEqual([]);
  }
});

test("without a signed-in account the top has no profile; it says why, and the way on is a retry, the sign-in sheet or the update", () => {
  onPlatform("ios");
  reset();
  // A build with no API has no account to read.
  expect(probe(useAccountTop, null)).toMatchObject({
    profile: null,
    view: { kind: "unconfigured" },
  });
  expect(probe(useAccountTop)).toMatchObject({
    profile: null,
    view: { kind: "checking" },
  });
  world.account = { data: undefined, isError: true };
  const failed = probe(useAccountTop).view;
  expect(failed.kind).toBe("failed");
  failed.onRetry?.();
  expect(world.events).toEqual(["refetch"]);
  world.account = { data: { kind: "signed_out" }, isError: false };
  const out = probe(useAccountTop);
  expect(out.profile).toBeNull();
  expect(out.view.kind).toBe("signed_out");
  out.view.onSignIn?.();
  world.account = {
    data: { kind: "upgrade_required", minVersion: "0.2.0" },
    isError: false,
  };
  const old = probe(useAccountTop).view;
  expect(old.kind).toBe("upgrade_required");
  old.onUpdate?.();
  expect(env.native.routes).toEqual([
    "push /settings/sign-in",
    'push /update {"minVersion":"0.2.0"}',
  ]);
});

test("the devices list names this phone and the others, and revoking a phone asks first and revokes only once the person goes ahead", async () => {
  onPlatform("ios");
  reset();
  const now = Date.now();
  world.devices.items = [
    {
      deviceId: "a",
      createdAt: now - 1e9,
      model: "Pixel 8",
      lastActiveAt: now,
      current: true,
    },
    {
      deviceId: "b",
      createdAt: now - 1e9,
      model: "iPhone 17",
      lastActiveAt: now - 2 * 3_600_000 - 1000,
      current: false,
    },
  ];
  const view = probe(() => useDevicesView(signedInAccount));
  expect(
    view.read.items.map((item) => [item.title, item.lastActive, item.current]),
  ).toEqual([
    ["This phone", null, true],
    ["iPhone 17", "Last active 2h ago", false],
  ]);
  expect([view.footer, view.revoking]).toEqual(["", false]);
  const group = draw(DevicesGroup, {
    read: view.read,
    footer: view.footer,
    revoking: view.revoking,
  });
  call(pressable(group, "Revoke iPhone 17"));
  expect(showing()).toMatchObject({ title: "Revoke iPhone 17?" });
  showing()?.onCancel();
  await settle();
  expect(world.events).toEqual([]);
  call(pressable(group, "Revoke iPhone 17"));
  showing()?.actions[0]?.run("");
  await settle();
  expect(world.events).toEqual(["revoke b"]);
  // Under the list: what the last revoke answered, or why a request failed.
  world.revoke = {
    isPending: true,
    isError: false,
    error: null,
    data: "revoked",
  };
  const revoking = probe(() => useDevicesView(signedInAccount));
  expect([revoking.footer, revoking.revoking]).toEqual([
    revokeText("revoked"),
    true,
  ]);
  const refused = new Error("refused");
  world.revoke = {
    isPending: false,
    isError: true,
    error: refused,
    data: undefined,
  };
  expect(probe(() => useDevicesView(signedInAccount)).footer).toBe(
    deviceErrorText(refused),
  );
  world.revoke.isError = false;
  world.devices.error = new Error("offline");
  // A list that could not be read has its own Try again in the failed row: the footer gives the reason alone.
  expect(probe(() => useDevicesView(signedInAccount)).footer).toBe(
    deviceReadFailureText(world.devices.error),
  );
});

test("deleting the account reads its confirmation as the question opens, offers only the providers that sign the account in, and deletes with the one the person picks", async () => {
  onPlatform("ios");
  reset();
  let reads = 0;
  world.message = () => {
    reads += 1;
    return Promise.resolve(DELETION_MESSAGE);
  };
  const deletion = (outcome?: "confirmation_cancelled") =>
    probe(() => useAccountDeletion(signedInAccount, outcome, noop));
  world.account.data = { ...SIGNED_IN, providers: ["google"] };
  const ask = deletion();
  // Building the hook reads nothing; asking does.
  expect(reads).toBe(0);
  ask.onAsk();
  await settle();
  expect(reads).toBe(1);
  expect(showing()).toMatchObject({ title: "Delete account?" });
  expect(buttons(showing()!)).toEqual([["Confirm with Google", "destructive"]]);
  showing()?.actions[0]?.run("");
  await settle();
  expect(world.events).toEqual(["delete with google"]);
  // Cancelling deletes nothing.
  ask.onAsk();
  await settle();
  showing()?.onCancel();
  await settle();
  expect(world.events).toEqual(["delete with google"]);
  // An API that does not say which providers: this build's.
  world.account.data = { ...SIGNED_IN, providers: [] };
  deletion().onAsk();
  await settle();
  expect(buttons(showing()!)).toEqual([
    ["Confirm with Apple", "destructive"],
    ["Confirm with Google", "destructive"],
  ]);
  showing()?.actions[0]?.run("");
  await settle();
  expect(world.events).toEqual(["delete with google", "delete with apple"]);
  // The row waits while the deletion runs; the last answer is said under it.
  world.removal.isPending = true;
  expect(deletion().deleting).toBe(true);
  world.removal = { isPending: false, isError: true, error: new Error("x") };
  expect(deletion().status).toContain("Nothing was deleted");
  world.removal.isError = false;
  expect(deletion("confirmation_cancelled").status).toBe(
    "Not confirmed. Nothing was deleted.",
  );
  expect(deletion().status).toBe("");
  expect(isDeleted("deleted")).toBe(true);
  expect(isDeleted("deleted_unerased")).toBe(true);
  expect(isDeleted("confirmation_cancelled")).toBe(false);
  expect(isDeleted(undefined)).toBe(false);
});
