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

/** The intro block of a form page: its words start where a plain page's do (FirstRunPage). */
const introOf = (tree: unknown) =>
  nodes(tree, "View").find((node) => styleOf(node).paddingTop !== undefined);

test("About You is a native form: the words spaced under the bar, the photo's circle with a (+) button on its corner and room round it, the name field and what the name is for", () => {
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
    // The words start the same distance under the bar on every first-run page,
    // and the next group brings its own gap under them (M3's 24 dp between groups).
    // Android opens the block with the page's title, M3's large title (the bar's row holds only Back).
    const intro = introOf(tree)!;
    expect(text(intro)).toBe(
      `${kind === "android" ? "About You" : ""}Add your name and, if you like, a photo.`,
    );
    // iOS: the words sit just under the large title, as its subtitle; their section has no top margin (DR-09).
    expect(styleOf(intro).paddingTop).toBe(kind === "android" ? 16 : 0);
    expect(styleOf(intro).paddingBottom).toBeUndefined();
    // No callout row: the photo is added from the (+) button on its bottom right corner.
    expect(
      formRows(tree).some((row) => row.label.includes("profile photo")),
    ).toBe(false);
    const add = pressable(tree, "Add a profile photo");
    expect(add.props.accessibilityRole).toBe("button");
    expect(symbols(add, "add")).toHaveLength(1);
    press(add);
    expect(picks).toEqual(["pick"]);
    const corner = nodes(tree, "View").find(
      (node) =>
        styleOf(node).position === "absolute" &&
        nodes(node, "Pressable").includes(add),
    )!;
    expect(styleOf(corner)).toMatchObject({ right: -3, bottom: -3 });
    // The photo has room above and below it.
    const room = nodes(tree, "View").find(
      (node) => styleOf(node).paddingBottom === 24,
    )!;
    expect(styleOf(room)).toMatchObject({
      alignItems: "center",
      paddingTop: 16,
    });
    expect(nodes(room, "Pressable")).toEqual([add]);
    // The field carries the name's keyboard, capitals and autofill.
    const field = nodes(
      tree,
      kind === "ios" ? "SwiftTextField" : "OutlinedTextField",
    )[0]!;
    // Android draws no card on this page: the field is outlined on the page.
    if (kind === "android")
      expect(
        everyNode(tree).filter(
          (node) =>
            node.type === "Column" &&
            modifiersOf(node).some((modifier) => modifier.$type === "clip"),
        ),
      ).toHaveLength(0);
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
  expect(picking.props.disabled).toBe(true);
  expect(picking.props.accessibilityState).toEqual({
    disabled: true,
    busy: true,
  });
});

/** The row an app has in the list, by what a screen reader calls it. */
const appRow = (tree: unknown, name: string) =>
  formRows(tree).find((row) => row.label.startsWith(`${name},`));

/** The Link button of an app's row, on either platform: what it says, its glyph, and its press. */
function linkButton(tree: unknown, label: string) {
  const ios = nodes(tree, "SwiftButton").find((node) =>
    modifiersOf(node).some(
      (modifier) =>
        modifier.$type === "accessibilityLabel" && modifier.label === label,
    ),
  );
  if (ios !== undefined)
    return {
      words: String(ios.props.label),
      press: ios.props.onPress as () => void,
    };
  const android = nodes(tree, "TextButton").find(
    (node) => modifierOf(node, "semantics").contentDescription === label,
  )!;
  return {
    words: text(android),
    press: android.props.onClick as () => void,
  };
}

test("Link Your Chat Apps is a native form with each app's own logo and a row for each app: one that can be linked has a visible Link button, Linked says it is, and an unavailable one only says so", () => {
  for (const kind of ["ios", "android"] as const) {
    reset();
    useThemeKind(kind);
    linking.accounts = [{ connection: { network: "instagram" } }];
    const tree = draw(LinkAppsScreen, {});
    expect(nodes(tree, "ScrollView")).toHaveLength(0);
    expect(text(introOf(tree))).toBe(
      `${kind === "android" ? "Link Your Chat Apps" : ""}Pick the apps you chat on. All your chats then show up in one list.`,
    );
    expect(said(tree)).toContain(
      "Your logins stay on this phone. You can link more apps any time in Settings.",
    );
    // Each app has its real logo (C137), drawn as vector art, not a generic glyph.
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
    link.press();
    expect(env.native.routes.at(-1)).toBe("push /onboarding/whatsapp");
    // Messenger's sign-in is not available: its row only says so, with no button.
    expect(said(tree)).toContain("Temporarily unavailable");
    expect(
      kind === "ios"
        ? nodes(tree, "SwiftButton").filter(
            (node) => node.props.label === "Link",
          )
        : nodes(tree, "TextButton"),
    ).toHaveLength(1);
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
