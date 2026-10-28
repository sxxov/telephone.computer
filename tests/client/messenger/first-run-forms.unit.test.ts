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
  styleOf,
  symbols,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The first run's short static lists as native forms (C132, NU-19), as the
// owner's review left them (C137, DR-03): About You with the photo's (+)
// button and its name field, Link Your Chat Apps with a visible Link action on
// each app and no callout. The screens' hooks are the app's own: each is
// replaced by a recorder.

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
const linking: {
  firstRun: boolean;
  accounts: unknown[];
  inventory: "loading" | "ready";
} = {
  firstRun: true,
  accounts: [],
  inventory: "ready",
};
await mock.module(source("features/connections/api.ts"), () => ({
  useLinkedAccounts: () => ({
    accounts: linking.accounts,
    inventory: linking.inventory,
  }),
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
  linking.inventory = "ready";
  security.data = { passcodeSet: true };
}

/** The first block of a form page (FlowPage `form`): the form's first section on iOS, the list's first item on Android. */
const introOf = (tree: unknown) =>
  nodes(nodes(tree, "Form")[0], "Section")[0] ??
  nodes(nodes(tree, "LazyColumn")[0], "Column")[0];

test("About You is a native form: the words spaced under the bar, the photo's circle with a (+) button on its corner and room round it, the name field and what the name is for", () => {
  for (const kind of ["ios", "android"] as const) {
    reset();
    useThemeKind(kind);
    profileDraft.setName("Aisha");
    const tree = draw(AboutYouScreen, {});
    expect(nodes(tree, "ScrollView")).toHaveLength(0);
    expect(nodes(tree, kind === "ios" ? "Form" : "LazyColumn")).toHaveLength(1);
    // iOS: the form's sections are a section apart, as a plain flow page's blocks are (AD0-72).
    if (kind === "ios")
      expect(
        modifierOf(nodes(tree, "Form")[0]!, "listSectionSpacing").spacing,
      ).toBe(env.theme.layout.section);
    expect(said(tree)).toContain("Add your name and, if you like, a photo.");
    expect(said(tree)).toContain(
      "Your name is shown to people you invite to a Space.",
    );
    // The form's first block is the page's: Android's large title, the words, then the photo, which the
    // person uses, so it is in the form's flow and not a picture.
    const intro = introOf(tree)!;
    expect(
      text(intro).startsWith(
        `${kind === "android" ? "About You" : ""}Add your name and, if you like, a photo.`,
      ),
    ).toBe(true);
    // No callout row: the photo is added from the photo itself, with the (+) on its corner (R3-47).
    expect(
      formRows(tree).some((row) => row.label.includes("profile photo")),
    ).toBe(false);
    const add = pressable(intro, "Add a profile photo");
    expect(add.props.accessibilityRole).toBe("button");
    expect(symbols(add, "add")).toHaveLength(1);
    press(add);
    expect(picks).toEqual(["pick"]);
    // The field carries the name's keyboard, capitals and autofill.
    const field = nodes(
      tree,
      kind === "ios" ? "SwiftTextField" : "TextField",
    )[0]!;
    // Android: the field is the one filled segment of its group, never an outlined box on the page (AD0-71).
    if (kind === "android")
      expect(
        everyNode(tree).filter(
          (node) =>
            node.type === "Column" &&
            modifiersOf(node).some((modifier) => modifier.$type === "clip"),
        ),
      ).toHaveLength(1);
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
  // With no name the return key goes nowhere (the field keeps one submit modifier throughout, DR-09).
  (modifierOf(field, "onSubmit").eventListener as () => void)();
  expect(saves).toHaveLength(0);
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
      expect(one(failed, "TextField").props.isError).toBe(true);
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
  // The button itself waits (busy, and takes no second press); its words stay.
  expect(pressable(saving, "Continue").props.accessibilityState).toEqual({
    disabled: true,
  });
  // The form keeps its shape while the save runs: no section comes or goes.
  expect(nodes(saving, "Section")).toHaveLength(nodes(idle, "Section").length);
});

test("the (+) button says Change once there is a photo, draws the photo in the circle, and waits while the picker runs", () => {
  reset();
  useThemeKind("ios");
  profileDraft.setPhoto("file:///photo.jpg");
  const changed = draw(AboutYouScreen, {});
  expect(pressable(changed, "Change profile photo")).toBeDefined();
  expect(nodes(changed, "Image")[0]?.props.source).toEqual({
    uri: "file:///photo.jpg",
  });
  photo.pending = true;
  const picking = pressable(draw(AboutYouScreen, {}), "Change profile photo");
  // The photo waits while the picker is open: busy, and it takes no press.
  expect(picking.props.accessibilityState).toMatchObject({ busy: true });
  expect(picking.props.disabled).toBe(true);
});

/** The row an app has in the list, by what a screen reader calls it. */
const appRow = (tree: unknown, name: string) =>
  formRows(tree).find((row) => row.label.startsWith(`${name},`));

/** The Link button of an app's row, on either platform: what it says, its glyph, and its press. */
function linkButton(tree: unknown, label: string) {
  const button = pressable(tree, label);
  const native = button.props.native as Node;
  return {
    // The Material module's button says its words as a prop.
    words: text(native) || String(native.props.label ?? ""),
    glyph:
      nodes(native, "SwiftImage").length > 0 ||
      nodes(native, "ComposeIcon").length > 0,
    press: button.props.onPress as () => void,
  };
}

test("Link Your Chat Apps is a native form with each app's own logo and a row for each app: one that can be linked has a visible Link button, Linked says it is, and an unavailable one says Unavailable there", () => {
  for (const kind of ["ios", "android"] as const) {
    reset();
    useThemeKind(kind);
    linking.accounts = [{ connection: { network: "instagram" } }];
    const tree = draw(LinkAppsScreen, {});
    expect(nodes(tree, "ScrollView")).toHaveLength(0);
    expect(text(introOf(tree))).toBe(
      `${kind === "android" ? "Link Your Chat Apps" : ""}Pick the apps you chat on. All your chats then show up in one list.`,
    );
    // Every Link is the kit's row button (R3-02, R3-03, R3-04).
    expect(said(tree)).toContain(
      "Your logins stay on this phone. You can link more apps any time in Settings.",
    );
    // Each app has its real logo (C137), drawn as vector art, not a generic glyph; the action area's fade is bands of views, no vector art (AD0-104).
    expect(nodes(tree, "Svg")).toHaveLength(3);
    for (const glyph of ["whatsapp", "instagram", "messenger"] as const)
      expect(symbols(tree, glyph)).toHaveLength(0);
    // Instagram is linked: its row says so, and has nothing to press.
    const instagram = appRow(tree, "Instagram");
    if (kind === "android")
      expect(instagram?.label).toBe(
        "Instagram, Sign in with Instagram, Linked",
      );
    expect(instagram?.press).toBeUndefined();
    // WhatsApp can be linked: its row shows the Link button, which opens the link.
    const link = linkButton(
      tree,
      "Link WhatsApp, Phone number and a pairing code",
    );
    expect(link.words).toBe("Link");
    // "+ Link" (R3-04): iOS draws the symbol at once; Android once its image is drawn (ui-kit-buttons).
    if (kind === "ios") expect(link.glyph).toBe(true);
    link.press();
    expect(env.native.routes.at(-1)).toBe("push /onboarding/whatsapp");
    // Messenger's sign-in is not available: its row is disabled and says "Unavailable" where the others say
    // "Linked" or "+ Link" (AD0-114), with no button.
    expect(said(tree)).toContain("Unavailable");
    expect(
      [
        ...nodes(tree, "SwiftButton").map(text),
        ...nodes(tree, "ButtonView").map((node) => node.props.label),
      ].filter((words) => words === "Link"),
    ).toHaveLength(1);
  }
});

test("while the phone's accounts are being opened no app is offered for linking: the Link buttons wait, off, and say they are reading what is linked", () => {
  for (const kind of ["ios", "android"] as const) {
    reset();
    useThemeKind(kind);
    linking.inventory = "loading";
    const tree = draw(LinkAppsScreen, {});
    // WhatsApp may already be linked: its row does not offer to link it.
    expect(() =>
      linkButton(tree, "Link WhatsApp, Phone number and a pairing code"),
    ).toThrow();
    const waiting = pressable(tree, "WhatsApp, reading what is linked");
    expect(waiting.props.disabled).toBe(true);
    // Once the accounts are read the button offers the link again.
    linking.inventory = "ready";
    expect(
      linkButton(
        draw(LinkAppsScreen, {}),
        "Link WhatsApp, Phone number and a pairing code",
      ).words,
    ).toBe("Link");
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

test("a phone with no passcode gets no callout here: Settings warns about it (DR-03)", () => {
  reset();
  useThemeKind("ios");
  security.data = { passcodeSet: false };
  const tree = draw(LinkAppsScreen, {});
  expect(said(tree)).not.toContain("passcode");
  expect(formRows(tree)[0]?.label).not.toContain("passcode");
});
