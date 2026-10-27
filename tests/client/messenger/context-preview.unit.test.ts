import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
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
const files = (await readdir(join(module, "ios"))).filter((name) =>
  name.endsWith(".swift"),
);
const swift = (
  await Promise.all(
    files.sort().map((name) => readFile(join(module, "ios", name), "utf8")),
  )
).join("\n");
/** The fields of one record of the Swift. */
const fieldsOf = (record: string) =>
  [
    ...(swift.match(
      new RegExp(`struct ${record}: Record \\{[^}]*\\}`, "u"),
    ) ?? [""])[0]!.matchAll(/@Field var (\w+)/gu),
  ].map((match) => match[1]);
const ignore = () => undefined;

test("every prop, event and action field is read by the Swift view", () => {
  const props: Omit<Required<ContextPreviewProps>, "children" | "style"> = {
    actions: [],
    cornerRadii: { topLeft: 18, topRight: 18, bottomRight: 6, bottomLeft: 18 },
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
    emoji: "👍",
    destructive: true,
    disabled: false,
    picked: false,
    detail: "Yours",
    group: "end",
    groupTitle: "Memories",
  };
  expect(fieldsOf("ContextAction")).toEqual(Object.keys(action));
  // The four corners of the lifted content, in the order React Native names them.
  expect(fieldsOf("PreviewCorners")).toEqual(Object.keys(props.cornerRadii));
});

test("the menu draws groups as inline sections, a picked mark, disabled items and a second line", () => {
  // A group of neighbouring actions is one inline section under its title, which the system sets apart with a divider.
  expect(swift).toContain('title: first.groupTitle ?? ""');
  expect(swift).toContain(".displayInline");
  expect(swift).toContain("actions[index].group == group");
  expect(swift).toContain("attributes.insert(.disabled)");
  expect(swift).toContain("attributes.insert(.destructive)");
  expect(swift).toContain("state: action.picked ? .on : .off");
  expect(swift).toContain("subtitle: action.detail");
});

test("a section whose actions all carry an emoji is a palette of emoji images that keep their colours (AD0-21)", () => {
  expect(swift).toContain(".displayAsPalette");
  expect(swift).toContain("allSatisfy");
  expect(swift).toContain("emojiImage(");
  // A template image would be tinted flat: an emoji is drawn as it is.
  expect(swift).toContain(".withRenderingMode(.alwaysOriginal)");
});

test("an item without a symbol keeps the column of the others' symbols with an empty image, so a menu has one leading edge (AD0-21)", () => {
  expect(swift).toContain("actions.contains { $0.systemImage != nil }");
  expect(swift).toContain(
    "imageOf(action) ?? (reservesImage ? emptyImage : nil)",
  );
  expect(swift).toContain("UIGraphicsImageRenderer(size: size).image { _ in }");
});

test("the content is lifted as a still copy and hidden while the menu is up, so it is not drawn twice (AD0-20)", () => {
  // UIKit shows a targeted preview's view live and never hides it: the copy is the preview, the content is hidden.
  expect(swift).toContain("snapshotView(afterScreenUpdates: false)");
  expect(swift).toContain(
    "UITargetedPreview(view: copy, parameters: parameters(for: copy.bounds), target: place)",
  );
  expect(swift).toContain("willDisplayMenuFor");
  expect(swift).toContain("content.alpha = 0");
  // It comes back when the menu is gone, and when the view leaves the screen with the menu up (no end is reported then).
  expect(swift).toContain("willEndFor");
  expect(swift).toContain("hiddenContent?.alpha = 1");
  expect(swift).toContain("if newWindow == nil { showContent() }");
  // The lifted and the landing copy are two, as a targeted preview's view can be used once.
  expect(swift).toContain("preview(of: liftCopy)");
  expect(swift).toContain("preview(of: landCopy)");
});

test("the lifted copy is clipped to the content's four corner radii, each held to what the content can take (AD0-20)", () => {
  expect(swift).toContain(
    "parameters.visiblePath = roundedPath(bounds, corners)",
  );
  for (const corner of ["topLeft", "topRight", "bottomRight", "bottomLeft"])
    expect(swift).toContain(`min(CGFloat(radii.${corner}), room)`);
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
    cornerRadii: { topLeft: 18, topRight: 18, bottomRight: 6, bottomLeft: 18 },
    onActionChosen: ignore,
    children: null,
  };
  const element = views.ContextPreviewView(props);
  expect(element.type).toBe("ContextPreview");
  expect(element.props).toMatchObject({ cornerRadii: props.cornerRadii });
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
