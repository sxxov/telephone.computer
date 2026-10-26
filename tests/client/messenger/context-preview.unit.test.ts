import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The app's long-press preview module (UL-07b, iOS only). Its Swift is
// compiled only in a device build, so these tests hold the parts the
// TypeScript view and the Swift view must agree on: the view's native name,
// every prop, event and action field, and the preview parameters that remove
// the lifted preview's shadow. A prop the Swift does not declare is dropped
// without a word on the device.

// Tests reach the app's modules by path, as the native stand-ins do
// (ui-native.support.ts); the samples are typed by the module's own props.
type ContextPreviewProps =
  import("../../../packages/client/messenger/modules/context-preview/types").ContextPreviewProps;
type ContextAction =
  import("../../../packages/client/messenger/modules/context-preview/types").ContextAction;

/** What the view function returns: the native element it draws. */
type Drawn = { type: unknown; props: Record<string, unknown> };
type Views = {
  ContextPreviewView: (props: r<ContextPreviewProps>) => Drawn;
  contextPreviewAvailable: () => boolean;
};

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/context-preview/",
    import.meta.url,
  ),
);
const swift = await readFile(
  join(module, "ios/ContextPreviewModule.swift"),
  "utf8",
);
const ignore = () => undefined;

test("every prop, event and action field is read by the Swift view", () => {
  const props: Omit<Required<ContextPreviewProps>, "children" | "style"> = {
    actions: [],
    cornerRadius: 18,
    onActionChosen: ignore,
  };
  expect(swift).toContain('Name("ContextPreview")');
  for (const key of Object.keys(props))
    expect(swift).toContain(
      key.startsWith("on") ? `Events("${key}")` : `Prop("${key}")`,
    );
  const action: Required<ContextAction> = {
    key: "delete",
    title: "Delete",
    systemImage: "trash",
    destructive: true,
    disabled: false,
    picked: false,
    detail: "Yours",
    group: "end",
    groupTitle: "Memories",
  };
  const fields = [...swift.matchAll(/@Field var (\w+)/gu)].map(
    (match) => match[1],
  );
  expect(fields).toEqual(Object.keys(action));
});

test("the menu draws groups as inline sections, a picked mark, disabled items and a second line", () => {
  // A group of neighbouring actions is one inline section under its title, which the system sets apart with a divider.
  expect(swift).toContain(
    'UIMenu(title: first.groupTitle ?? "", options: .displayInline',
  );
  expect(swift).toContain("actions[index].group == group");
  expect(swift).toContain("attributes.insert(.disabled)");
  expect(swift).toContain("attributes.insert(.destructive)");
  expect(swift).toContain("state: action.picked ? .on : .off");
  expect(swift).toContain("subtitle: action.detail");
});

test("the lifted preview draws no shadow and no background", () => {
  expect(swift).toContain("parameters.shadowPath = UIBezierPath()");
  expect(swift).toContain("parameters.backgroundColor = .clear");
  // The same preview lifts the bubble and puts it back.
  expect(swift).toContain("highlightPreviewForItemWithIdentifier");
  expect(swift).toContain("dismissalPreviewForItemWithIdentifier");
});

/** The module's index with `expo` replaced: the native views asked for, and which native modules the build has. */
async function moduleWith(modules: readonly string[]) {
  const asked: string[] = [];
  const anchor = join(module, "index.tsx");
  await mock.module(realpathSync(Bun.resolveSync("expo", anchor)), () => ({
    requireNativeView: (moduleName: string) => {
      asked.push(moduleName);
      return moduleName;
    },
    requireOptionalNativeModule: (moduleName: string) =>
      modules.includes(moduleName) ? { name: moduleName } : null,
  }));
  const views = (await import(anchor)) as Views;
  return { asked, views };
}

test("the view draws the module's native view once, with the props it was given", async () => {
  const { asked, views } = await moduleWith(["ContextPreview"]);
  const props = {
    actions: [{ key: "copy", title: "Copy" }],
    cornerRadius: 18,
    onActionChosen: ignore,
    children: null,
  };
  const element = views.ContextPreviewView(props);
  expect(element.type).toBe("ContextPreview");
  expect(element.props).toMatchObject({ cornerRadius: 18 });
  views.ContextPreviewView(props);
  expect(asked).toEqual(["ContextPreview"]);
});

test("a build says whether it has the native view, without asking for the view", async () => {
  // A dev client built before the Swift was added has no such module: the menu is the system's own then.
  const without = await moduleWith([]);
  expect(without.views.contextPreviewAvailable()).toBe(false);
  expect(without.asked).toEqual([]);
  const built = await moduleWith(["ContextPreview"]);
  expect(built.views.contextPreviewAvailable()).toBe(true);
  expect(built.asked).toEqual([]);
});
