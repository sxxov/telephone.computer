import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { ApiError } from "../../../packages/client/messenger/src/api/client";
import { profileDraft } from "../../../packages/client/messenger/src/features/auth/profile";
import "./first-run-ui.support";
import { formRows, rowOf, said } from "./form-rows.support";
import {
  draw,
  env,
  everyNode,
  loadSource,
  modifierOf,
  modifiersOf,
  nodes,
  pressable,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The first run's short static lists as native forms (C132, NU-19): About You
// with its name field, Link Your Chat Apps with the passcode notice. The
// screens' hooks are the app's own: each is replaced by a recorder.

const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );

const picks: string[] = [];
const photo = { pending: false };
await mock.module(source("features/auth/api.ts"), () => ({
  useProfileDraft: () => profileDraft.getDraft(),
  usePickProfilePhoto: () => ({
    isPending: photo.pending,
    mutate: () => picks.push("pick"),
  }),
  useFirstRunActive: () => linking.firstRun,
}));
const saves: { name: string; options: r<Record<string, () => void>> }[] = [];
const save: { pending: boolean; error: unknown } = {
  pending: false,
  error: null,
};
await mock.module(source("features/account/api.ts"), () => ({
  useSaveProfileName: () => ({
    isPending: save.pending,
    isError: save.error !== null,
    error: save.error,
    mutate: (name: string, options: r<Record<string, () => void>>) =>
      saves.push({ name, options: options ?? {} }),
  }),
}));
const linking: { firstRun: boolean; accounts: unknown[] } = {
  firstRun: true,
  accounts: [],
};
await mock.module(source("features/connections/api.ts"), () => ({
  useLinkedAccounts: () => ({ accounts: linking.accounts }),
}));
const security: { data: { passcodeSet: boolean } | undefined } = {
  data: { passcodeSet: true },
};
await mock.module(source("features/security/api.ts"), () => ({
  useDeviceSecurity: () => ({ data: security.data }),
}));

const AboutYouScreen = await loadSource(
  "features/auth/screens/AboutYouScreen.tsx",
  "AboutYouScreen",
);
const LinkAppsScreen = await loadSource(
  "features/connections/screens/LinkAppsScreen.tsx",
  "LinkAppsScreen",
);
const PasscodeNotice = await loadSource(
  "features/security/components/PasscodeNotice.tsx",
  "PasscodeNotice",
);

const one = (tree: unknown, type: string): Node => {
  const found = nodes(tree, type);
  expect(found).toHaveLength(1);
  return found[0]!;
};
const press = (node: r<Node>) => (node.props.onPress as () => void)();

function reset() {
  profileDraft.clear();
  picks.length = 0;
  saves.length = 0;
  env.native.routes.length = 0;
  photo.pending = false;
  save.pending = false;
  save.error = null;
  linking.firstRun = true;
  linking.accounts = [];
  security.data = { passcodeSet: true };
}

test("About You is a native form: the photo's circle, a row that adds the photo, the name field and what the name is for", () => {
  for (const kind of ["ios", "android"] as const) {
    reset();
    useThemeKind(kind);
    profileDraft.setName("Aisha");
    const tree = draw(AboutYouScreen, {});
    expect(nodes(tree, "ScrollView")).toHaveLength(0);
    expect(nodes(tree, kind === "ios" ? "Form" : "LazyColumn")).toHaveLength(1);
    expect(said(tree)).toContain("Add your name and, if you like, a photo.");
    expect(said(tree)).toContain(
      "Your name is shown to people you invite to a Space.",
    );
    // The photo is chosen from a row of the form, which says it is optional; a screen reader reads those two words.
    const add = rowOf(tree, "Add a profile photo, Optional");
    expect(text(add.node)).toContain("Add a profile photo");
    expect(text(add.node)).toContain("Optional");
    add.press?.();
    expect(picks).toEqual(["pick"]);
    // The field carries the name's keyboard, capitals and autofill.
    const field = nodes(
      tree,
      kind === "ios" ? "SwiftTextField" : "OutlinedTextField",
    )[0]!;
    // Android draws no card around the field: it is outlined on the page, while the photo row has its card.
    if (kind === "android") {
      const cards = everyNode(tree).filter(
        (node) =>
          node.type === "Column" &&
          modifiersOf(node).some((modifier) => modifier.$type === "clip"),
      );
      expect(cards).toHaveLength(1);
      expect(nodes(cards[0], "OutlinedTextField")).toHaveLength(0);
    }
    expect(
      kind === "ios"
        ? modifierOf(field, "textContentType").textContentType
        : modifierOf(field, "semantics").contentType,
    ).toBe("name");
    expect(field.props.maxLength).toBe(AUTH_NAME_MAX_LENGTH);
    expect(
      (field.props[kind === "ios" ? "text" : "value"] as { state: string })
        .state,
    ).toBe("Aisha");
  }
});

test("typing in the name field keeps the draft, Continue waits for a name, and the return key goes on only once there is one", () => {
  reset();
  useThemeKind("ios");
  const empty = draw(AboutYouScreen, {});
  expect(pressable(empty, "Continue").props.accessibilityState).toEqual({
    disabled: true,
  });
  const field = one(empty, "SwiftTextField");
  expect(
    modifiersOf(field).some((modifier) => modifier.$type === "onSubmit"),
  ).toBe(false);
  (field.props.onTextChange as (text: string) => void)("Aisha  ");
  expect(profileDraft.getDraft().name).toBe("Aisha  ");
  const named = draw(AboutYouScreen, {});
  expect(pressable(named, "Continue").props.accessibilityState).toEqual({
    disabled: false,
  });
  press(pressable(named, "Continue"));
  expect(saves.map((saved) => saved.name)).toEqual(["Aisha  "]);
  // The return key does the same as Continue; the save goes on to the next page.
  (
    modifierOf(one(named, "SwiftTextField"), "onSubmit")
      .eventListener as () => void
  )();
  expect(saves).toHaveLength(2);
  saves[1]!.options.onSuccess?.();
  expect(env.native.routes).toEqual(["push /onboarding/link-apps"]);
});

test("a name that could not be saved says why under the field, in the error state, and a save that runs says so on the button, not in a row that moves the form", () => {
  reset();
  profileDraft.setName("Aisha");
  save.error = new ApiError("invalid_request", 400);
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    const failed = draw(AboutYouScreen, {});
    expect(said(failed)).toContain("That name cannot be used. Try another.");
    if (kind === "android")
      expect(one(failed, "OutlinedTextField").props.isError).toBe(true);
  }
  save.error = new Error("offline");
  useThemeKind("ios");
  expect(said(draw(AboutYouScreen, {}))).toContain(
    "Could not save your name. Check your connection and try again.",
  );
  save.error = null;
  const idle = draw(AboutYouScreen, {});
  save.pending = true;
  const saving = draw(AboutYouScreen, {});
  expect(pressable(saving, "Saving…").props.accessibilityState).toEqual({
    disabled: true,
  });
  expect(() => pressable(saving, "Continue")).toThrow();
  // The form keeps its shape while the save runs: no section comes or goes.
  expect(nodes(saving, "Section")).toHaveLength(nodes(idle, "Section").length);
  expect(nodes(saving, "ProgressView")).toHaveLength(0);
});

test("the photo row says Change once there is a photo, and waits while the picker runs", () => {
  reset();
  useThemeKind("ios");
  profileDraft.setPhoto("file:///photo.jpg");
  const changed = draw(AboutYouScreen, {});
  expect(text(rowOf(changed, "Change profile photo, Optional").node)).toContain(
    "Change profile photo",
  );
  photo.pending = true;
  const picking = rowOf(
    draw(AboutYouScreen, {}),
    "Change profile photo, Optional",
  );
  expect(picking.disabled).toBe(true);
});

/** The row an app has in the list, by what a screen reader calls it. */
const appRow = (tree: unknown, name: string) =>
  formRows(tree).find((row) => row.label.startsWith(`${name},`));

test("Link Your Chat Apps is a native form with a row for each app: a row that can be linked is itself the button, Linked says it is, and an unavailable one only says so", () => {
  for (const kind of ["ios", "android"] as const) {
    reset();
    useThemeKind(kind);
    linking.accounts = [{ connection: { network: "instagram" } }];
    const tree = draw(LinkAppsScreen, {});
    expect(nodes(tree, "ScrollView")).toHaveLength(0);
    expect(said(tree)).toContain(
      "Your logins stay on this phone. You can link more apps any time in Settings.",
    );
    // Instagram is linked: its row says so and takes no press.
    const instagram = appRow(tree, "Instagram");
    expect(instagram?.label).toBe("Instagram, Sign in with Instagram, Linked");
    expect(instagram?.press).toBeUndefined();
    // WhatsApp can be linked: the row opens the link, with the words of the action, and no button sits in it.
    const whatsapp = rowOf(
      tree,
      "Link WhatsApp, Phone number and a pairing code",
    );
    whatsapp.press?.();
    expect(env.native.routes.at(-1)).toBe("push /onboarding/whatsapp");
    expect(nodes(whatsapp.node, "SwiftImage")).toHaveLength(
      kind === "ios" ? 1 : 0,
    );
    expect(nodes(tree, "TextButton")).toHaveLength(0);
    // Messenger's sign-in is not available: its row only says so.
    const messenger = appRow(tree, "Messenger");
    expect(messenger?.label).toBe("Messenger, Temporarily unavailable");
    expect(messenger?.press).toBeUndefined();
  }
});

test("in the first run Continue waits for one linked app and goes on to the import; opened from Settings, Done closes the screen", () => {
  reset();
  useThemeKind("ios");
  const none = draw(LinkAppsScreen, {});
  expect(
    pressable(none, "Link an app to continue").props.accessibilityState,
  ).toEqual({ disabled: true });
  linking.accounts = [{ connection: { network: "whatsapp" } }];
  press(pressable(draw(LinkAppsScreen, {}), "Continue"));
  expect(env.native.routes).toEqual(["push /onboarding/importing"]);
  linking.firstRun = false;
  press(pressable(draw(LinkAppsScreen, {}), "Done"));
  expect(env.native.routes.at(-1)).toBe("back");
});

test("a phone with no passcode gets a warning section above the apps, with the reason; one with a passcode gets none", () => {
  reset();
  useThemeKind("ios");
  const protectedTree = draw(LinkAppsScreen, {});
  expect(said(protectedTree)).not.toContain("no passcode");
  security.data = { passcodeSet: false };
  const warned = draw(LinkAppsScreen, {});
  const row = rowOf(
    warned,
    "This phone has no passcode, This phone has no passcode, so anyone holding it can read the chats stored on it. Set a passcode or screen lock in the phone's settings to protect them.",
  );
  expect(row.press).toBeUndefined();
  // The warning leads: its section comes before the apps'.
  expect(formRows(warned)[0]?.label).toBe(row.label);
  // Unread, the answer is not a warning.
  security.data = undefined;
  expect(said(draw(LinkAppsScreen, {}))).not.toContain("no passcode");
  expect(draw(PasscodeNotice, {})).toBeNull();
  security.data = { passcodeSet: false };
  expect(pressRowless(draw(PasscodeNotice, {}))).toBe(true);
});

function pressRowless(tree: unknown): boolean {
  return formRows(tree).every((row) => row.press === undefined);
}
