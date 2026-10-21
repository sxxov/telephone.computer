import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  decorations,
  dialogOf,
  dialogsOf,
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  text,
  themeOf,
  touchHeight,
  useThemeKind,
  type Node,
  type ThemeKind,
} from "./ui.support";

// The catalogue is the kit's page per component: every variant and state, on
// both platforms, one route each. These tests pin the rules (coverage, a page
// that draws, controls that are reachable), not what a page looks like.

type Page = {
  slug: string;
  title: string;
  covers: readonly string[];
  frame?: "scroll" | "form" | "screen";
  Content: (props: r<Record<string, never>>) => unknown;
};
type Folder = { folder: string; pages: readonly Page[] };

const FOLDERS = (await loadSource(
  "ui/catalogue/registry.ts",
  "CATALOGUE_FOLDERS",
)) as unknown as readonly Folder[];
const pageFor = (await loadSource(
  "ui/catalogue/registry.ts",
  "pageFor",
)) as unknown as (component: string) => Page | undefined;
const IndexScreen = await loadSource(
  "ui/catalogue/CatalogueIndexScreen.tsx",
  "CatalogueIndexScreen",
);
const PageScreen = await loadSource(
  "ui/catalogue/CataloguePageScreen.tsx",
  "CataloguePageScreen",
);

const KINDS: ThemeKind[] = ["ios", "ios-dark", "android", "android-dark"];

/**
 * Kit components that have no page yet. A component leaves this list when its
 * page lands (the test fails while a listed component has one); a component
 * must never join it. UL-08 and the kit cards (UL-10…UL-17) empty it.
 */
const NO_PAGE_YET: Record<string, readonly string[]> = {
  primitives: [],
  controls: [],
  lists: [],
  fields: [],
  overlays: [],
  identity: [],
  feedback: [],
  // The root every route runs in: it mounts the providers and hosts once, so a page cannot mount it again.
  screens: ["AppRoot"],
  patterns: [],
  "domain/chats": [],
  "domain/conversation": [],
  "domain/memories": [],
  "domain/gallery": [],
  // The host every native control sits in: it draws nothing of its own.
  components: ["NativeHost"],
  form: [],
  // The navigator every page runs in.
  shell: ["ShellStack"],
};

/**
 * Today's kit folders, which the UI library's folders replace (UL-30 removes
 * them). Where a library folder exports the same name, the old component's
 * page is `<folder>-<name>`, so `ui-catalogue/<name>` is the library's page.
 */
const DEPRECATED = ["components", "form", "shell"];

const kitFile = (folder: string, file: string) =>
  fileURLToPath(
    new URL(
      `../../../packages/client/messenger/src/ui/${folder}/${file}`,
      import.meta.url,
    ),
  );

/** The functions a kit folder exports: its components (a capital letter, in a .tsx file) and its hooks. */
function exportsOf(folder: string): { components: string[]; all: string[] } {
  const found = readdirSync(kitFile(folder, ""))
    .filter((file: string) => /\.tsx?$/.test(file))
    .flatMap((file: string) =>
      [
        ...readFileSync(kitFile(folder, file), "utf8").matchAll(
          /^export (?:function|const) ([A-Za-z0-9_]+)/gm,
        ),
      ].map((match) => ({
        name: match[1] ?? "",
        component: file.endsWith(".tsx"),
      })),
    );
  const all = found.map((one) => one.name);
  const components = found
    .filter((one) => one.component && /^[A-Z][A-Za-z0-9]*$/.test(one.name))
    .filter((one) => !/^[A-Z0-9_]+$/.test(one.name))
    .map((one) => one.name);
  return { components, all };
}

const covered = (folder: r<Folder>) =>
  new Set(folder.pages.flatMap((page: r<Page>) => [...page.covers]));

test("every exported component of a kit folder has a catalogue page, except the ones on the shrinking list", () => {
  expect(FOLDERS.map((folder) => folder.folder).sort()).toEqual(
    Object.keys(NO_PAGE_YET).sort(),
  );
  for (const folder of FOLDERS) {
    const missing = exportsOf(folder.folder)
      .components.filter((name: string) => !covered(folder).has(name))
      .sort();
    expect({ folder: folder.folder, missing }).toEqual({
      folder: folder.folder,
      missing: [...(NO_PAGE_YET[folder.folder] ?? [])].sort(),
    });
  }
});

test("a page covers only what its folder exports, and no two pages share a slug", () => {
  const slugs = new Set<string>();
  for (const folder of FOLDERS) {
    const exported = new Set(exportsOf(folder.folder).all);
    for (const page of folder.pages) {
      expect(slugs.has(page.slug)).toBe(false);
      slugs.add(page.slug);
      expect(page.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const name of page.covers)
        expect({ page: page.slug, name, exported: exported.has(name) }).toEqual(
          {
            page: page.slug,
            name,
            exported: true,
          },
        );
    }
  }
});

test("a page's route is the kebab-case of its first component, and a component's own name finds it", () => {
  const library = new Set(
    FOLDERS.filter((folder) => !DEPRECATED.includes(folder.folder)).flatMap(
      (folder) => exportsOf(folder.folder).components,
    ),
  );
  for (const folder of FOLDERS)
    for (const page of folder.pages) {
      const [first] = page.covers;
      // A page of hooks (`useBarButton`) names its own route.
      if (first === undefined || !/^[A-Z]/.test(first)) continue;
      const kebab = first.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      const replaced = DEPRECATED.includes(folder.folder) && library.has(first);
      expect(page.slug).toBe(replaced ? `${folder.folder}-${kebab}` : kebab);
      if (!replaced) expect(pageFor(first)).toBe(page);
      expect(pageFor(page.slug)).toBe(page);
    }
  expect(pageFor("NoSuchComponent")).toBeUndefined();
});

/** Every page, each on both platforms in light and dark. */
function drawn(): { page: Page; kind: ThemeKind; tree: unknown }[] {
  return FOLDERS.flatMap((folder) =>
    folder.pages.flatMap((page: r<Page>) =>
      KINDS.map((kind: ThemeKind) => {
        useThemeKind(kind);
        env.system.os = kind.startsWith("ios") ? "ios" : "android";
        env.native.params = {};
        return { page, kind, tree: draw(page.Content as never, {}) };
      }),
    ),
  );
}

test("every page draws on both platforms, and every control on it is labelled, a button, tab or mark, and reachable", () => {
  for (const { page, kind, tree } of drawn()) {
    const where = `${page.slug} on ${kind}`;
    expect({ where, drew: tree !== undefined }).toEqual({ where, drew: true });
    for (const control of nodes(tree, "Pressable")) {
      const named = String(control.props.accessibilityLabel ?? "");
      expect({ where, named: named.length > 0 }).toEqual({
        where,
        named: true,
      });
      expect([
        "button",
        "tab",
        "checkbox",
        "radio",
        "adjustable",
        "link",
        "imagebutton",
      ]).toContain(control.props.accessibilityRole as string);
      const style = styleOf(control);
      if (style.height !== undefined || style.minHeight !== undefined)
        expect(touchHeight(control)).toBeGreaterThanOrEqual(
          themeOf(kind).size.hit,
        );
    }
  }
});

test("no page sets a shadow or a border, so none of the components did", () => {
  for (const { page, kind, tree } of drawn()) {
    // Google's brand rules give its own sign-in button an outline in some looks.
    const found = decorations(tree).filter(
      (key: string) =>
        !(page.slug === "google-sign-in-button" && key.startsWith("border")),
    );
    expect({ page: page.slug, kind, found }).toEqual({
      page: page.slug,
      kind,
      found: [],
    });
  }
});

test("the toggle page draws each platform's own switch: SwiftUI's on iOS, Compose's on Android", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    env.native.params = {};
    const tree = draw(pageFor("toggle-row")!.Content as never, {});
    expect(
      nodes(tree, kind.startsWith("ios") ? "Switch" : "ComposeSwitch"),
    ).toHaveLength(5);
  }
});

test("a deep link's query opens the dialog or the sheet it names", () => {
  useThemeKind("ios");
  env.native.params = { open: "destructive" };
  const closed = draw(pageFor("confirm-dialog")!.Content as never, {});
  expect(dialogOf(closed, "Unlink WhatsApp?").props.visible).toBe(true);
  env.native.params = {};
  const none = draw(pageFor("confirm-dialog")!.Content as never, {});
  expect(dialogsOf(none).some((dialog) => dialog.props.visible === true)).toBe(
    false,
  );
  env.native.params = { open: "sheet" };
  const sheet = draw(pageFor("bottom-sheet")!.Content as never, {});
  expect(text(sheet)).toContain("Message memories");
  env.native.params = {};
  expect(
    text(draw(pageFor("bottom-sheet")!.Content as never, {})),
  ).not.toContain("Message memories");
});

test("the index lists every page under its kit folder, and a row opens that page's route", () => {
  useThemeKind("android");
  env.native.routes.length = 0;
  const tree = draw(IndexScreen, {});
  const rows = nodes(tree, "Pressable");
  const pages = FOLDERS.flatMap((folder) => folder.pages);
  expect(rows).toHaveLength(pages.length);
  for (const folder of FOLDERS)
    expect(text(tree)).toContain(
      `src/ui/${folder.folder} · ${String(folder.pages.length)} pages`,
    );
  const [first] = pages;
  const row = rows.find((node) =>
    String(node.props.accessibilityLabel).startsWith(first!.title),
  );
  (row!.props.onPress as () => void)();
  expect(env.native.routes).toEqual([`push /ui-catalogue/${first!.slug}`]);
});

test("a page's route draws that page under its title, takes a component's own name, and says so for a name it has no page for", () => {
  useThemeKind("ios");
  env.native.params = { component: "PrimaryButton" };
  const tree = draw(PageScreen, {});
  const [screen] = nodes(tree, "Stack.Screen");
  expect((screen as Node).props.options).toMatchObject({
    title: "Primary button",
  });
  expect(nodes(tree, "ScrollView")).toHaveLength(1);
  env.native.params = { component: "form-row" };
  const form = draw(PageScreen, {});
  expect(nodes(form, "ScrollView")).toHaveLength(0);
  expect(nodes(form, "Form")).toHaveLength(1);
  env.native.params = { component: "NoSuchComponent" };
  expect(text(draw(PageScreen, {}))).toContain(
    "No catalogue page is called NoSuchComponent",
  );
  env.native.params = {};
});
