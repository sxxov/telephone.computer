import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Stand-ins for the app's own native modules (split from ui-native.support.ts, which re-exports the flags below):
// each view draws one host element named for it, and each availability check reads a flag a test can flip.
const host = (type: string) => (props: r<Record<string, unknown>>) => ({
  type,
  props,
});
/**
 * Whether the build has the long-press preview module's native view: a test of
 * the system menu that draws without it sets this false, and true again after.
 */
export const contextPreview = { available: true };
/** What a reply sheet asked of the menu's lifted message (W4-SHEET-3): the places it gave it, and the times it let it go. */
export const heldMenu = {
  holding: false,
  holds: [] as number[],
  releases: 0,
  dimFades: 0,
};
/** Whether the build has the app's iOS modules for the segmented control (UL-38) and the scroll edge container: tests flip them. */
export const segmentedControl = { available: true, systemWeights: true };
export const scrollEdge = { available: true };
/** How many times the app asked the iOS search glass module for the stacked search field's glass (UL-72). */
export const searchGlass = { asked: 0 };
/** The path of one of the app's own native modules' index, as the app imports it. */
const ownModule = (name: string) =>
  realpathSync(
    fileURLToPath(
      new URL(
        `../../../packages/client/messenger/modules/${name}/index.tsx`,
        import.meta.url,
      ),
    ),
  );
// The app's own Material 3 Expressive module (DR-16, UL-07, UL-07b): the expressive menu, buttons, pill chip and search field.
await mock.module(ownModule("material-expressive"), () =>
  Object.fromEntries(
    "MenuButtonView ChipView ButtonView IconButtonView SearchFieldView ConnectedButtonGroupView InfoPopoverView"
      .split(" ")
      .map((name) => [name, host(name)]),
  ),
);
// The app's own iOS module for the message long-press menu (UL-07b): the system context menu over its child.
await mock.module(ownModule("context-preview"), () => ({
  ContextPreviewView: host("ContextPreviewView"),
  contextPreviewAvailable: () => contextPreview.available,
  holdsMenuMessage: () => heldMenu.holding,
  fadeMenuDim: () => {
    heldMenu.dimFades += 1;
  },
  holdMenuMessage: (bottom: number) => {
    heldMenu.holds.push(bottom);
  },
  releaseMenuMessage: (_now?: boolean) => {
    heldMenu.releases += 1;
  },
}));

// The app's own iOS modules (UL-38): the segmented control with titles that follow the text size, and the container that gives the page's scroll view its bottom edge effect.
await mock.module(ownModule("segmented-control"), () => ({
  SegmentedControlView: host("SegmentedControlView"),
  segmentedControlAvailable: () => segmentedControl.available,
  segmentedControlSystemWeights: () => segmentedControl.systemWeights,
}));
await mock.module(ownModule("scroll-edge"), () => ({
  ScrollEdgeView: host("ScrollEdgeView"),
  BarBlurView: host("BarBlurView"),
  scrollEdgeAvailable: () => scrollEdge.available,
}));
// The app's own iOS module that gives the navigation bar's stacked search field the system glass (UL-72).
await mock.module(ownModule("search-glass"), () => ({
  applySearchGlass: () => {
    searchGlass.asked += 1;
  },
}));
