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
  };
  const fields = [...swift.matchAll(/@Field var (\w+)/gu)].map(
    (match) => match[1],
  );
  expect(fields).toEqual(Object.keys(action));
});

test("the lifted preview draws no shadow and no background", () => {
  expect(swift).toContain("parameters.shadowPath = UIBezierPath()");
  expect(swift).toContain("parameters.backgroundColor = .clear");
  // The same preview lifts the bubble and puts it back.
  expect(swift).toContain("highlightPreviewForItemWithIdentifier");
  expect(swift).toContain("dismissalPreviewForItemWithIdentifier");
});

test("the view draws the module's native view once, with the props it was given", async () => {
  const asked: string[] = [];
  const anchor = join(module, "index.tsx");
  await mock.module(realpathSync(Bun.resolveSync("expo", anchor)), () => ({
    requireNativeView: (moduleName: string) => {
      asked.push(moduleName);
      return moduleName;
    },
  }));
  const views = (await import(anchor)) as Views;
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
