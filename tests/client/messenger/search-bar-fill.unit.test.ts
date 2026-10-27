import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The app's search bar observer (UL-45, iOS only): the system draws its glass over the navigation bar's search
// field when search starts and when a scrolled page pins it, and the observer gives the field the kit's fill each
// time. Its Swift is compiled only in a device build, so these tests hold what the TypeScript and the Swift must
// agree on, and that nothing in it waits on a clock (AP-13).

type Drawn = { type: unknown; props: Record<string, unknown> };
type Views = {
  SearchBarFillView: (props: r<{ fill: string }>) => Drawn;
  searchBarFillAvailable: () => boolean;
};

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/search-bar-fill/",
    import.meta.url,
  ),
);
const swift = await readFile(
  join(module, "ios/SearchBarFillModule.swift"),
  "utf8",
);

test("the observer takes the fill as a colour and finds the screen's own search controller from where it is drawn", () => {
  expect(swift).toContain('Name("SearchBarFill")');
  expect(swift).toContain(
    'Prop("fill") { (view: SearchBarFillView, fill: UIColor)',
  );
  // The nearest view controller above it that holds a search controller: the screen it is on, never another in the stack.
  expect(swift).toContain("screen.navigationItem.searchController");
  expect(swift).toContain("responder = next");
  // The header may attach the controller after this view mounts: a bounded look again on the first layouts.
  expect(swift).toContain("misses < 8");
});

test("the field takes the fill again whenever the system changes its background and as search presents and dismisses", () => {
  expect(swift).toContain("field.observe(\\.backgroundColor");
  expect(swift).toContain("field.backgroundColor = fill");
  for (const move of [
    "willPresentSearchController",
    "didPresentSearchController",
    "willDismissSearchController",
    "didDismissSearchController",
  ])
    expect(swift).toContain(`func ${move}(`);
  // A fill that is already the field's is not set again, so setting it does not start the observer over.
  expect(swift).toContain(
    "guard field.backgroundColor !== fill else { return }",
  );
  expect(swift).toContain("guard !applying");
});

test("nothing in the observer waits on a clock or polls: it acts on the system's own changes", () => {
  for (const wait of [
    "asyncAfter",
    "Timer",
    "CADisplayLink",
    "sleep",
    "Thread",
  ])
    expect(swift).not.toContain(wait);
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
  expect(without.views.searchBarFillAvailable()).toBe(false);
  expect(without.asked).toEqual([]);
  const built = await moduleWith(["SearchBarFill"]);
  expect(built.views.searchBarFillAvailable()).toBe(true);
  expect(built.views.SearchBarFillView({ fill: "#EEEEEE" }).type).toBe(
    "SearchBarFill",
  );
  built.views.SearchBarFillView({ fill: "#EEEEEE" });
  expect(built.asked).toEqual(["SearchBarFill"]);
});
