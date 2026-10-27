import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The app's segmented control module (UL-38, iOS only). Its Swift is compiled only in a device build, so these tests
// hold the parts the TypeScript view and the Swift view must agree on: the view's native name, every prop and event,
// and the title font that makes its titles follow the text size (AD0-75). A prop the Swift does not declare is
// dropped without a word on the device.

type SegmentedControlViewProps =
  import("../../../packages/client/messenger/modules/segmented-control/types").SegmentedControlViewProps;

type Drawn = { type: unknown; props: Record<string, unknown> };
type Views = {
  SegmentedControlView: (props: r<SegmentedControlViewProps>) => Drawn;
  segmentedControlAvailable: () => boolean;
  segmentedControlSystemWeights: () => boolean;
};

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/segmented-control/",
    import.meta.url,
  ),
);
const swift = await readFile(
  join(module, "ios/SegmentedControlModule.swift"),
  "utf8",
);
const ignore = () => undefined;

test("every prop and event is read by the Swift view", () => {
  const props: Omit<Required<SegmentedControlViewProps>, "style"> = {
    segments: [{ key: "monthly", title: "Monthly" }],
    selected: "monthly",
    fontSize: 15,
    fontWeight: "semibold",
    scheme: "dark",
    onSegmentChosen: ignore,
    accessibilityLabel: "Billing period",
  };
  expect(swift).toContain('Name("SegmentedControl")');
  // The build says it draws the system's weights, so the app knows an earlier build does not (AD2-3).
  expect(swift).toContain('Constants(["systemWeights": true])');
  // The accessibility label is React Native's own prop: the Swift view does not read it.
  for (const key of Object.keys(props).filter(
    (name) => name !== "accessibilityLabel",
  ))
    expect(swift).toContain(
      key.startsWith("on") ? `Events("${key}")` : `Prop("${key}")`,
    );
  expect([...swift.matchAll(/@Field var (\w+)/gu)].map((m) => m[1])).toEqual([
    "key",
    "title",
  ]);
});

test("the titles are the system font at the size the app sets: the chosen one in the weight it names, the others regular (AD0-75, AD2-3)", () => {
  expect(swift).toContain(
    "UIFont.systemFont(ofSize: fontSize, weight: weight)",
  );
  expect(swift).toContain(
    "UIFont.systemFont(ofSize: fontSize, weight: .regular)",
  );
  expect(swift).toContain(
    "setTitleTextAttributes([.font: others], for: .normal)",
  );
  expect(swift).toContain(
    "setTitleTextAttributes([.font: chosen], for: .selected)",
  );
  for (const weight of ["bold", "semibold", "medium"])
    expect(swift).toContain(`case "${weight}"`);
  // The system's own control, so its sliding glass thumb stays.
  expect(swift).toContain("UISegmentedControl()");
  expect(swift).toContain("overrideUserInterfaceStyle");
});

test("a choice reports its key, and only a segment that exists", () => {
  expect(swift).toContain('onSegmentChosen(["key": segments[index].key])');
  expect(swift).toContain("index >= 0, index < segments.count");
});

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
  const { asked, views } = await moduleWith(["SegmentedControl"]);
  const props = {
    segments: [{ key: "a", title: "A" }],
    selected: "a",
    fontSize: 15,
    fontWeight: "semibold" as const,
    scheme: "light" as const,
    onSegmentChosen: ignore,
  };
  const element = views.SegmentedControlView(props);
  expect(element.type).toBe("SegmentedControl");
  expect(element.props).toMatchObject({ fontSize: 15, selected: "a" });
  views.SegmentedControlView(props);
  expect(asked).toEqual(["SegmentedControl"]);
});

test("a build says whether it has the native view, without asking for the view", async () => {
  // A dev client built before the module was added has none: SwiftUI's picker is drawn then.
  const without = await moduleWith([]);
  expect(without.views.segmentedControlAvailable()).toBe(false);
  expect(without.asked).toEqual([]);
  const built = await moduleWith(["SegmentedControl"]);
  expect(built.views.segmentedControlAvailable()).toBe(true);
});

test("an earlier build, whose view draws every title in one weight, does not say it has the system's weights, and neither does a build without the module (AD2-3)", async () => {
  const built = await moduleWith(["SegmentedControl"]);
  // The stand-in module has no `systemWeights` constant, as a build before it has none.
  expect(built.views.segmentedControlSystemWeights()).toBe(false);
  const without = await moduleWith([]);
  expect(without.views.segmentedControlSystemWeights()).toBe(false);
});
