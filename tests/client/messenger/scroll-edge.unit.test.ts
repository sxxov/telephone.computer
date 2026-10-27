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

test("the page's scroll view is held strongly while it is observed, and its observation is ended while it is alive: on a switch, when the container leaves the window and on its own deinit (the KVO removal crash, UL-55)", () => {
  // One observation, not an array that is let go with whatever holds it: the old page is let go only after it ended.
  expect(swift).toContain("private var page: UIScrollView?");
  expect(swift).toContain("private var observation: NSKeyValueObservation?");
  expect(swift).not.toContain("[NSKeyValueObservation]");
  const letGo = swift.slice(
    swift.indexOf("private func letGo()"),
    swift.indexOf("private func attach()"),
  );
  expect(letGo.indexOf("observation?.invalidate()")).toBeGreaterThan(-1);
  expect(letGo.indexOf("observation?.invalidate()")).toBeLessThan(
    letGo.indexOf("page = nil"),
  );
  expect(letGo).toContain("removeInteraction(old)");
  // Every path that changes or drops the page goes through it.
  const attach = swift.slice(
    swift.indexOf("private func attach()"),
    swift.indexOf("private func softenBottom()"),
  );
  expect(attach.indexOf("letGo()")).toBeLessThan(
    attach.indexOf("addInteraction(next)"),
  );
  const moved = swift.slice(
    swift.indexOf("override func didMoveToWindow()"),
    swift.indexOf("override func layoutSubviews()"),
  );
  expect(moved).toContain("guard window != nil else {");
  expect(moved).toContain("letGo()");
  const laidOut = swift.slice(
    swift.indexOf("override func layoutSubviews()"),
    swift.indexOf("override func safeAreaInsetsDidChange()"),
  );
  expect(laidOut).toContain("held.window == nil");
  expect(swift).toContain("deinit {\n    observation?.invalidate()");
});

test("a page at rest at its top shows the bar's large title: once the push is over it is moved a point and put back, and an inset that grew follows; a page a finger or momentum moves is never touched (AD1-17)", () => {
  expect(swift).toContain("override func safeAreaInsetsDidChange()");
  const check = swift.slice(
    swift.indexOf("private func checkInset("),
    swift.indexOf("private func settleAfterTransition()"),
  );
  expect(check).toContain("scroll.adjustedContentInset.top");
  expect(check).toContain("top > before + 0.5");
  expect(check).toContain("abs(scroll.contentOffset.y + before) < 1");
  expect(check).toContain("abs(scroll.contentOffset.y + top) < 1");
  expect(check).toContain("!scroll.isTracking, !scroll.isDragging");
  expect(check).toContain("!scroll.isDecelerating");
  expect(check).toContain("y: -top - 1");
  // The point goes back on the next main queue turn, when the bar has read the page.
  expect(check).toContain("DispatchQueue.main.async");
  // It waits for the bar's decision: the end of the push or pop that brought the screen, not a clock.
  const settle = swift.slice(
    swift.indexOf("private func settleAfterTransition()"),
    swift.indexOf("private func screenController()"),
  );
  expect(settle).toContain("transitionCoordinator");
  expect(settle).toContain("checkInset(settled: true)");
  expect(swift).not.toContain("asyncAfter");
  // It reads the inset after the bar's change has reached the page, never from inside the change, and only for the top mark.
  expect(swift).toContain("insetCheckQueued");
  expect(swift).toContain('guard edge == "top", !insetCheckQueued');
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

test("the top edge effect is drawn only while content has passed under the bar: hidden at rest at the page's top, a page that does not scroll never draws one (AD5-1)", () => {
  const settle = swift.slice(
    swift.indexOf("private func settleTopEffect("),
    swift.indexOf("private func checkInsetSoon()"),
  );
  // At rest (the offset at or above the adjusted inset, a pull past the top too) the effect is hidden, and shown otherwise.
  expect(settle).toContain(
    "scroll.contentOffset.y <= -scroll.adjustedContentInset.top + 0.5",
  );
  expect(settle).toContain("scroll.topEdgeEffect.isHidden = resting");
  // It follows the page's own scrolling: the offset is watched, and the style stays soft for when it shows.
  expect(swift).toContain("scroll.observe(\\.contentOffset");
  expect(swift).toContain("self.settleTopEffect(scroll)");
  // The page's other changes (the bar's inset, the first look) settle it too, in case the navigator applied its style again.
  const check = swift.slice(
    swift.indexOf("private func checkInset("),
    swift.indexOf("private func settleAfterTransition()"),
  );
  expect(check).toContain("settleTopEffect(scroll)");
  // The offset's observation is ended while the page is alive, before it is let go, as the content size's is (UL-55).
  const letGo = swift.slice(
    swift.indexOf("private func letGo()"),
    swift.indexOf("private func attach()"),
  );
  expect(letGo.indexOf("offsetObservation?.invalidate()")).toBeGreaterThan(-1);
  expect(letGo.indexOf("offsetObservation?.invalidate()")).toBeLessThan(
    letGo.indexOf("page = nil"),
  );
  expect(swift).toContain(
    "deinit {\n    observation?.invalidate()\n    offsetObservation?.invalidate()",
  );
});

test("the page's scroll view is found outward from the container, never inside it, and a page without one is not searched for ever", () => {
  expect(swift).toContain("ancestor = root.superview");
  expect(swift).toContain("if view === self { continue }");
  expect(swift).toContain("misses < 8");
  expect(swift).toContain("didMoveToWindow");
});

test("the views are never read from inside UIKit's insertion of them: didMoveToWindow only schedules the search, and a null entry of a view's subviews is skipped (UL-53)", () => {
  const moved = swift.slice(
    swift.indexOf("override func didMoveToWindow()"),
    swift.indexOf("override func layoutSubviews()"),
  );
  // The search ran inside `_addSubview:positioned:relativeTo:` and crashed on a half-inserted view tree.
  expect(moved).toContain("attachSoon()");
  expect(moved).not.toContain("attach()");
  expect(moved).not.toContain("pageScrollView");
  expect(swift).toContain("DispatchQueue.main.async");
  // A prop update does not read the tree either: the module's own entry points are the deferred search and the layout.
  expect(swift).toContain("view.attachSoon()");
  expect(swift).not.toMatch(/\bview\.attach\(\)/);
  // The walk reads the raw array, not Swift's bridged one, which traps on a null entry.
  expect(swift).toContain("CFArrayGetValueAtIndex(list, index)");
  expect(swift).not.toContain("contentsOf: view.subviews");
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
