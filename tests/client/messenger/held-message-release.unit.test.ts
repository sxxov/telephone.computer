import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { endAnchor } from "../../../packages/client/messenger/src/features/conversation/end-anchor";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import { env, loadSource, useThemeKind } from "./conversation.support";
import { createElement, mount } from "./ui.support";
import { message } from "./read-model.support";
import { transitions } from "./navigation.support";

// The menu's lifted copy of the message Reply was chosen on is a window of its own over the app (modules/context-preview). It is up from the
// Reply to the sheet's going, so every way that ends the sheet or the screen must let it go, or it stays over the next page (W4-SHEET-3: once, for
// 2 s over the chat list, after a screen was left soon after Reply). Four ways end it: the sheet put away, the list leaving the screen, the screen
// losing focus, and, for a Reply that never gets a sheet, the module's own wait.

const Timeline = await loadSource(
  "features/conversation/components/Timeline.tsx",
  "Timeline",
);
const useReleaseOnBlur = (await loadSource(
  "features/conversation/held-release.ts",
  "useReleaseOnBlur",
)) as unknown as (anchor: r<{ leave: () => void }>) => void;

const NOW = Date.parse(message(5).sentAt);

/** The module's copy as the screen sees it: up from the Reply (the module set it in the tap), given places, let go. */
function copyOf() {
  const copy = { up: true, places: [] as number[], gone: [] as string[] };
  const held = {
    has: () => copy.up,
    hold: (bottom: number) => {
      copy.places.push(bottom);
    },
    release: (now: boolean) => {
      copy.up = false;
      copy.gone.push(now ? "at once" : "faded");
    },
  };
  return { copy, anchor: endAnchor(held) };
}

/** The timeline's props with the sheet in the state asked for: its first commit (no place for the message yet), settled (held), or gone. */
function props(
  anchor: ReturnType<typeof endAnchor>,
  sheet: "first" | "settled" | "gone",
) {
  const events: readonly TimelineEvent[] = [message(1), message(2)];
  return {
    rows: timelineRows(events, NOW, null),
    ready: true,
    skeletonAfter: 100,
    group: null,
    rise: 0,
    failed: false,
    hasOlder: false,
    loadingOlder: false,
    onLoadOlder: () => undefined,
    onRetry: () => undefined,
    onVisible: () => undefined,
    renderMessage: () => createElement("View", {}),
    extraData: undefined,
    footer: null,
    anchor,
    inset: { top: 134, bottom: 100 },
    keyboardOffset: 26,
    sheetUp: sheet !== "gone",
    heldRow: sheet === "gone" ? null : 1,
    lift: sheet === "settled" ? { key: "k", index: 2, above: 300 } : null,
  };
}

test("the sheet put away lets the copy go; before it has a place for the message the copy stays", () => {
  useThemeKind("ios-glass");
  const { copy, anchor } = copyOf();
  const shown = mount(Timeline, props(anchor, "first"));
  shown.flush();
  // The sheet's first commit: the menu's copy stands for the row, and nothing releases it (the Reply set it a moment before).
  expect(copy.up).toBe(true);
  shown.update(props(anchor, "settled"));
  shown.flush();
  expect(copy.places).toHaveLength(1);
  expect(copy.up).toBe(true);
  shown.update(props(anchor, "gone"));
  shown.flush();
  expect(copy.up).toBe(false);
  // The sheet's going fades the copy off its row, which shows under it.
  expect(copy.gone).toEqual(["faded"]);
  shown.unmount();
});

test("the list leaving the screen lets the copy go, with the sheet up or not yet laid out", () => {
  useThemeKind("ios-glass");
  for (const sheet of ["first", "settled"] as const) {
    const { copy, anchor } = copyOf();
    const shown = mount(Timeline, props(anchor, sheet));
    shown.flush();
    expect(copy.up, sheet).toBe(true);
    shown.unmount();
    expect(copy.up, sheet).toBe(false);
    // A screen going takes the copy off at once: a fade left it over the chat list for frames.
    expect(copy.gone, sheet).toEqual(["at once"]);
  }
});

/** The stack tells the screen one of its events (the router mock records each listener by name). */
const fire = (name: string, data?: unknown) =>
  transitions.get(name)?.({ data });

/** A screen with a copy up and the hook that lets it go, drawn once. */
function screenWithCopy() {
  const { copy, anchor } = copyOf();
  env.native.focused = true;
  const probe = mount(
    ((inner: r<{ anchor: r<{ leave: () => void }> }>) => {
      useReleaseOnBlur(inner.anchor);
      return null;
    }) as never,
    { anchor },
  );
  probe.flush();
  return { copy, probe, anchor };
}

test("the screen losing focus lets the copy go before the list is gone", () => {
  const { copy, probe, anchor } = screenWithCopy();
  expect(copy.up).toBe(true);
  // Another screen opens over it (a link, the app's own navigation): the focus effect's cleanup.
  env.native.focused = false;
  probe.update({ anchor });
  probe.flush();
  expect(copy.up).toBe(false);
  env.native.focused = true;
  probe.unmount();
});

test("a screen popped (the back button, a gesture) lets the copy go as the transition starts, not as it ends: the copy stayed over the chat list for the transition and after", () => {
  const { copy, probe } = screenWithCopy();
  // A transition that opens a screen is not a going.
  fire("transitionStart", { closing: false });
  expect(copy.up).toBe(true);
  fire("transitionStart", { closing: true });
  expect(copy.up).toBe(false);
  expect(copy.gone).toEqual(["at once"]);
  probe.unmount();
});

test("a screen covered by another, or removed with no transition, lets the copy go at its first sign", () => {
  for (const sign of ["blur", "beforeRemove"]) {
    const { copy, probe } = screenWithCopy();
    expect(copy.up, sign).toBe(true);
    fire(sign);
    expect(copy.up, sign).toBe(false);
    probe.unmount();
  }
});

test("a screen that is gone listens to nothing", () => {
  const { copy, probe } = screenWithCopy();
  probe.unmount();
  copy.up = true;
  fire("transitionStart", { closing: true });
  fire("blur");
  expect(copy.up).toBe(true);
});

test("with no copy up the anchor lets nothing go and the row is not hidden", () => {
  useThemeKind("ios-glass");
  const copy = { releases: 0 };
  const anchor = endAnchor({
    has: () => false,
    hold: () => undefined,
    release: () => {
      copy.releases += 1;
    },
  });
  expect(anchor.copying()).toBe(false);
  const shown = mount(Timeline, props(anchor, "first"));
  shown.flush();
  shown.unmount();
  // Only the list's own unmount releases (the module's release does nothing when no copy is up).
  expect(copy.releases).toBe(1);
});

test("a Reply that gets no sheet lets the copy go after the module's wait, and one the sheet placed does not (the Swift)", () => {
  const swift = readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/modules/context-preview/ios/MenuPresentation.swift",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  // A kept copy asks again after 2 s whether the sheet gave it a place; if not it is released, as the sheet's going releases it.
  expect(swift).toContain(
    "DispatchQueue.main.asyncAfter(deadline: .now() + 2)",
  );
  expect(swift).toContain(
    "if let self, self.keeping, !self.given { self.release() }",
  );
  // `release` ends everything the copy is: the row shows, the copy fades and the overlay goes, and a second call does nothing.
  const release = swift.slice(swift.indexOf("func release(now: Bool = false)"));
  expect(release.slice(0, release.indexOf("func cancel()"))).toContain(
    "guard keeping else { return }",
  );
  expect(release).toContain("self.teardown()");
  const teardown = swift.slice(swift.indexOf("private func teardown()"));
  expect(teardown).toContain("overlay.removeFromSuperview()");
  expect(teardown).toContain("source.alpha = 1");
  // The module's one handle on it is held strongly until `release`, so a freed view cannot orphan the overlay.
  expect(swift).toContain("static var holding: MenuPresentation?");
  expect(swift).toContain("Self.holding = nil");
});
