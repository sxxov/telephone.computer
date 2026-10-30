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
  BarBlurView: (props: r<Record<string, unknown>>) => Drawn;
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
const watchSwift = await readFile(
  join(module, "ios/ScrollWatch.swift"),
  "utf8",
);
const blurSwift = await readFile(join(module, "ios/BarBlur.swift"), "utf8");

test("the container carries the system's scroll edge interaction for the bottom edge of the page's scroll view", () => {
  expect(swift).toContain('Name("ScrollEdge")');
  expect(swift).toContain("UIScrollEdgeElementContainerInteraction()");
  expect(swift).toContain("next.scrollView = scroll");
  expect(swift).toContain("next.edge = .bottom");
  expect(swift).toContain("addInteraction(next)");
  // A scroll view that has changed is followed: the old interaction goes first.
  expect(swift).toContain("removeInteraction(old)");
});

test("the page's scroll view is held weakly, and what watches it is stopped while it is alive: on a switch, when the container leaves the window, when the page is gone and on its own deinit (the KVO crashes, UL-55 and UL-74)", () => {
  expect(swift).toContain("private weak var page: UIScrollView?");
  expect(swift).toContain("private var watch: ScrollWatch?");
  // The container holds no observation of its own: the watch is the one thing that listens to the page.
  expect(swift).not.toContain("observe(");
  expect(swift).not.toContain("NSKeyValueObservation");
  const letGo = swift.slice(
    swift.indexOf("private func letGo()"),
    swift.indexOf("private func attach()"),
  );
  expect(letGo.indexOf("watch?.stop()")).toBeGreaterThan(-1);
  expect(letGo.indexOf("watch?.stop()")).toBeLessThan(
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
  expect(laidOut).toContain("page?.window == nil");
  expect(swift).toContain("deinit {\n    watch?.stop()");
});

test("a React Native scroll view is never observed through KVO: the watch is a listener of its component view (`addScrollListener:`, told in scrollViewDidScroll), removed with `stop()`, and only another kind of scroll view is observed, held until then (UL-74)", () => {
  expect(watchSwift).toContain('NSSelectorFromString("addScrollListener:")');
  expect(watchSwift).toContain('NSSelectorFromString("removeScrollListener:")');
  expect(watchSwift).toContain("owner.responds(to: Self.addListener)");
  expect(watchSwift).toContain("func scrollViewDidScroll(");
  // The listener path returns before the KVO fallback is reached, and the fallback holds its page until stop().
  const start = watchSwift.slice(
    watchSwift.indexOf("init(scroll: UIScrollView"),
    watchSwift.indexOf("func stop()"),
  );
  expect(start.indexOf("perform(Self.addListener")).toBeGreaterThan(-1);
  expect(start.indexOf("return")).toBeGreaterThan(
    start.indexOf("perform(Self.addListener"),
  );
  expect(start.indexOf("return")).toBeLessThan(
    start.indexOf("pinned = scroll"),
  );
  expect(start.indexOf("pinned = scroll")).toBeLessThan(
    start.indexOf("scroll.observe("),
  );
  // The registration or the observation ends while the page and its host are alive, before the page is let go.
  const stop = watchSwift.slice(watchSwift.indexOf("func stop()"));
  expect(stop.indexOf("observation?.invalidate()")).toBeLessThan(
    stop.indexOf("pinned = nil"),
  );
  expect(stop).toContain("perform(Self.removeListener, with: self)");
  // The listener never keeps the page or the component view alive, and `deinit` hands nothing to Objective-C.
  expect(watchSwift).toContain("private weak var scroll: UIScrollView?");
  expect(watchSwift).toContain("private weak var host: UIView?");
  expect(watchSwift).not.toMatch(/deinit\s*\{/);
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
  expect(swift).toContain("default: .soft");
  expect(swift).toContain("controls.style = style");
  // The controls' effect is the scroll view's bottom edge, or its top edge for an inverted list (`flipped`).
  expect(swift).toContain(
    "flipped ? scroll.topEdgeEffect : scroll.bottomEdgeEffect",
  );
  // The content's size is watched through the page's watch, and the container's own layouts ask again.
  expect(swift).toContain("ScrollWatch(scroll: scroll, kind: .size)");
  const laidOut = swift.slice(
    swift.indexOf("override func layoutSubviews()"),
    swift.indexOf("override func safeAreaInsetsDidChange()"),
  );
  expect(laidOut).toContain("softenBottom()");
  // No clock: the style follows the page's own changes.
  expect(swift).not.toContain("asyncAfter");
  expect(swift).not.toContain("Timer");
});

test("with the top edge the container marks the page's scroll view soft under the bar, and holds no interaction (AD0-51)", () => {
  expect(swift).toContain('Prop("edge")');
  expect(swift).toContain('if edge == "top" {');
  expect(swift).toContain("bar.style = UIScrollEdgeEffect.Style.soft");
  // The bar's effect is the scroll view's top edge, or its bottom edge for an inverted list (`flipped`).
  expect(swift).toContain(
    "flipped ? scroll.bottomEdgeEffect : scroll.topEdgeEffect",
  );
});

test("an inverted list (flipped): the bar's container asks for the scroll view's bottom edge and the page rests under the bar at the end of its content, not at offset zero (C147)", () => {
  expect(swift).toContain('Prop("flipped")');
  expect(swift).toContain('if edge == "top", flipped {');
  expect(swift).toContain("next.edge = .bottom");
  // The controls' container at the page's bottom is the scroll view's top edge for such a list.
  expect(swift).toContain("next.edge = flipped ? .top : .bottom");
  expect(swift).toContain(
    "scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom",
  );
  expect(swift).toContain("scroll.contentOffset.y >= end - 0.5");
});

test("the soft edge the system does not draw for an inverted list is a blur of its own material under the bar, masked by a gradient, from public API only (C147, W4-EDGE-2)", () => {
  // A second view of the same module: a new module needs a native config file the incremental build does not copy.
  expect(swift).toContain("View(BarBlurView.self)");
  for (const prop of ["from", "solid", "ramp", "tone"]) {
    expect(swift).toContain(`Prop("${prop}")`);
  }
  // The system's material in effect views, so the content behind the bar is blurred and not painted over.
  expect(blurSwift).toContain("UIBlurEffect(style: .systemThinMaterial)");
  expect(blurSwift).toContain("UIVisualEffectView(effect: nil)");
  // Progressive by steps: a mask does not fade an effect view's blur (measured: the blur ran to the mask's last row and stopped on a line), and a view a
  // few points tall blurs only what is inside it (a smear of streaks, W4-EDGE-3). So the ramp is ten bands, each a taller effect view (its band and the
  // blur's reach either side) cut to the band by an opaque rectangle, at a part of the material's radius that a paused animator holds, falling by a cube
  // from the full blur to none, so the bands that meet crisp text blur by a fraction of a point.
  expect(blurSwift).toContain("private static let steps = 10");
  expect(blurSwift).toContain("private static let reach: CGFloat = 28");
  expect(blurSwift).toContain(
    "pow(1 - CGFloat($0 + 1) / CGFloat(BarBlurView.steps + 1), 3)",
  );
  expect(blurSwift).toContain("BlurBand(fraction: 1)");
  expect(blurSwift).toContain("animator.fractionComplete = fraction");
  expect(blurSwift).toContain("animator.pausesOnCompletion = true");
  expect(blurSwift).toContain("view.mask = cut");
  // The parts of the effect take only once the view has a size: the bands are held again after the first layout (measured: held at once, every band drew the full blur).
  expect(blurSwift).toContain("if !laidOut, !bounds.isEmpty, window != nil {");
  expect(blurSwift).toContain(
    "DispatchQueue.main.async { [weak self] in self?.holdBands() }",
  );
  expect(blurSwift).toContain("cut.backgroundColor = .black");
  // An animator left active when its view is gone crashes: it is ended on deinit, on leaving the window and before it is made again.
  expect(blurSwift).toContain("animator?.stopAnimation(true)");
  expect(blurSwift).toContain("deinit { release() }");
  expect(blurSwift).toContain("didBecomeActiveNotification");
  // The tone is its own view over the steps and fades to clear with them; the view never takes a touch; public API only.
  expect(blurSwift).toContain("CAGradientLayer.self");
  expect(blurSwift).toContain("isUserInteractionEnabled = false");
  expect(blurSwift).not.toMatch(
    /_UI|NSSelectorFromString|value\(forKey|CAFilter/,
  );
  // Dimmed hardest under the status bar, less under the controls, gone at the ramp's end; the dock's edge is the same view turned over.
  expect(blurSwift).toContain(
    "(0, 0.94), (solidAt, 0.94), (edge, 0.7), (fullTo, 0.7), (1, 0)",
  );
  expect(blurSwift).toContain("if fromBottom { stops = stops.reversed()");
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
  expect(settle).toContain("effect.isHidden = resting");
  // It follows the page's own scrolling: the offset is watched, and the style stays soft for when it shows.
  expect(swift).toContain("ScrollWatch(scroll: scroll, kind: .offset)");
  expect(swift).toContain("self.settleTopEffect(scroll)");
  // The page's other changes (the bar's inset, the first look) settle it too, in case the navigator applied its style again.
  const check = swift.slice(
    swift.indexOf("private func checkInset("),
    swift.indexOf("private func settleAfterTransition()"),
  );
  expect(check).toContain("settleTopEffect(scroll)");
  // The offset's watch is stopped while the page is alive, before it is let go, as the content size's is (UL-55, UL-74).
  const letGo = swift.slice(
    swift.indexOf("private func letGo()"),
    swift.indexOf("private func attach()"),
  );
  expect(letGo.indexOf("watch?.stop()")).toBeGreaterThan(-1);
  expect(letGo.indexOf("watch?.stop()")).toBeLessThan(
    letGo.indexOf("page = nil"),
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

test("the blur is the module's native view by its class name, drawn once per build that has the module", async () => {
  const built = await moduleWith(["ScrollEdge"]);
  const drawn = built.views.BarBlurView({ from: "top", solid: 54, ramp: 24 });
  expect(drawn.type).toBe("ScrollEdge");
  built.views.BarBlurView({ from: "bottom", solid: 34, ramp: 24 });
  expect(built.asked).toEqual(["ScrollEdge"]);
});
