import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The app's scroll edge container (UL-38, iOS only): the controls floating over the bottom of a page shape the page's
// scroll edge effect, so the page fades under them as under the system's own bars (AD0-104). Its Swift is compiled
// only in a device build, so these tests hold what the TypeScript and the Swift must agree on.

type Drawn = { type: unknown; props: Record<string, unknown> };
type Views = {
  ScrollEdgeView: (props: r<{ children: unknown }>) => Drawn;
  scrollEdgeAvailable: () => boolean;
};

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/scroll-edge/",
    import.meta.url,
  ),
);
const swift = await readFile(
  join(module, "ios/ScrollEdgeModule.swift"),
  "utf8",
);

test("the container carries the system's scroll edge interaction for the bottom edge of the page's scroll view", () => {
  expect(swift).toContain('Name("ScrollEdge")');
  expect(swift).toContain("UIScrollEdgeElementContainerInteraction()");
  expect(swift).toContain("next.scrollView = scroll");
  expect(swift).toContain("next.edge = .bottom");
  expect(swift).toContain("addInteraction(next)");
  // A scroll view that has changed is followed: the old interaction goes first.
  expect(swift).toContain("removeInteraction(old)");
});

test("the bottom edge effect is soft, asked for as the page's content changes size: the interaction's own automatic style drew nothing under the controls (AD0-104, AD0-54)", () => {
  expect(swift).toContain(
    "scroll.bottomEdgeEffect.style = UIScrollEdgeEffect.Style.soft",
  );
  expect(swift).toContain("scroll.observe(\\.contentSize");
  // No clock: the style follows the page's own changes.
  expect(swift).not.toContain("asyncAfter");
  expect(swift).not.toContain("Timer");
});

test("with the top edge the container marks the page's scroll view soft under the bar, and holds no interaction (AD0-51)", () => {
  expect(swift).toContain('Prop("edge")');
  expect(swift).toContain('if edge == "top" {');
  expect(swift).toContain(
    "scroll.topEdgeEffect.style = UIScrollEdgeEffect.Style.soft",
  );
});

test("the page's scroll view is found outward from the container, never inside it, and a page without one is not searched for ever", () => {
  expect(swift).toContain("ancestor = root.superview");
  expect(swift).toContain("if view === self { continue }");
  expect(swift).toContain("misses < 8");
  expect(swift).toContain("didMoveToWindow");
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

test("the view draws the module's native view once, and a build says whether it has it without asking for the view", async () => {
  const without = await moduleWith([]);
  expect(without.views.scrollEdgeAvailable()).toBe(false);
  expect(without.asked).toEqual([]);
  const built = await moduleWith(["ScrollEdge"]);
  expect(built.views.scrollEdgeAvailable()).toBe(true);
  expect(built.views.ScrollEdgeView({ children: null }).type).toBe(
    "ScrollEdge",
  );
  built.views.ScrollEdgeView({ children: null });
  expect(built.asked).toEqual(["ScrollEdge"]);
});
