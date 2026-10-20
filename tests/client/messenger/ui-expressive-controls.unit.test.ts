import { expect, test } from "bun:test";
import {
  draw,
  env,
  load,
  modifiersOf,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./ui.support";

// The controls of the Material 3 Expressive kit (DR-01, ui.md 1.10): each is
// the platform's own component where it has one.

const SheetHandle = await load("components/Sheet.tsx", "SheetHandle");
const BottomSheet = await load("components/Sheet.tsx", "BottomSheet");
const SelectMenu = await load("components/SelectMenu.tsx", "SelectMenu");
const Checkbox = await load("components/SelectionControls.tsx", "Checkbox");
const Radio = await load("components/SelectionControls.tsx", "Radio");
const ButtonGroup = await load("components/ButtonGroup.tsx", "ButtonGroup");
const Fab = await load("components/Fab.tsx", "Fab");
const Loading = await load("components/Loading.tsx", "Loading");
const SearchField = await load("components/SearchField.tsx", "SearchField");
const Snackbar = await load("components/Snackbar.tsx", "Snackbar");

const noop = () => undefined;
const SORTS = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest first" },
];

test("a sheet's drag handle is M3's 32 x 4 dp pill in a 48 dp area on Android, and the system's grabber on iOS", () => {
  useThemeKind("android");
  const [area, pill] = nodes(draw(SheetHandle, {}), "View");
  expect(styleOf(area!)).toMatchObject({ height: 48, alignItems: "center" });
  expect(styleOf(pill!)).toMatchObject({
    width: 32,
    height: 4,
    borderRadius: 2,
    backgroundColor: env.theme.tokens.mutedForeground,
  });
  useThemeKind("ios-glass");
  expect(draw(SheetHandle, {})).toBeNull();
});

test("a bottom sheet is Material's modal sheet with its drag handle on Android, composed only while open, and SwiftUI's sheet on iOS", () => {
  useThemeKind("android");
  const child = { type: "Content", props: {} };
  expect(
    draw(BottomSheet, { open: false, onDismiss: noop, children: child }),
  ).toBeNull();
  const open = draw(BottomSheet, {
    open: true,
    onDismiss: noop,
    children: child,
  });
  const [sheet] = nodes(open, "ModalBottomSheet");
  expect(sheet?.props).toMatchObject({
    showDragHandle: true,
    containerColor: env.theme.tokens.popover,
  });
  expect(nodes(sheet, "Content")).toHaveLength(1);
  useThemeKind("ios-glass");
  const ios = draw(BottomSheet, {
    open: true,
    onDismiss: noop,
    children: child,
  });
  expect(nodes(ios, "BottomSheet")[0]?.props.isPresented).toBe(true);
});

test("an Android menu marks the chosen option with a container and a check, and keeps every label in line", () => {
  useThemeKind("android");
  const picked: string[] = [];
  const tree = draw(SelectMenu, {
    icon: "sort",
    label: "Sort results",
    options: SORTS,
    selected: "relevance",
    onSelect: (key: string) => picked.push(key),
  });
  const items = nodes(tree, "DropdownMenuItem");
  expect(items).toHaveLength(2);
  const backgrounds = items.map((item: r<Node>) =>
    modifiersOf(item).find((modifier) => modifier.$type === "background"),
  );
  expect(backgrounds[0]).toMatchObject({ color: env.theme.tokens.container });
  expect(backgrounds[1]).toBeUndefined();
  // Every item has a leading slot: the check on the chosen one, a spacer of its size on the rest.
  const leading = items.map(
    (item: r<Node>) => nodes(item, "DropdownMenuItem.LeadingIcon")[0],
  );
  expect(leading.every((slot) => slot !== undefined)).toBe(true);
  expect(nodes(leading[1], "ComposeSpacer")).toHaveLength(1);
  expect(
    modifiersOf(items[0]!).find((modifier) => modifier.$type === "semantics"),
  ).toMatchObject({ contentDescription: "Relevance, selected" });
  (items[1]?.props.onClick as () => void)();
  expect(picked).toEqual(["newest"]);
});

test("a checkbox and a radio button are Material's on Android and the symbol marks on iOS, each named", () => {
  useThemeKind("android");
  const box = nodes(
    draw(Checkbox, { checked: true, onChange: noop, label: "Select Mum" }),
    "Checkbox",
  )[0];
  expect(box?.props.value).toBe(true);
  expect(modifiersOf(box!)[0]).toMatchObject({
    contentDescription: "Select Mum",
  });
  const radio = nodes(
    draw(Radio, { selected: false, onSelect: noop, label: "Team" }),
    "RadioButton",
  )[0];
  expect(radio?.props.selected).toBe(false);
  useThemeKind("ios-glass");
  const changed: boolean[] = [];
  const [press] = nodes(
    draw(Checkbox, {
      checked: false,
      onChange: (value: boolean) => changed.push(value),
      label: "Select Mum",
    }),
    "Pressable",
  );
  expect(press?.props).toMatchObject({
    accessibilityRole: "checkbox",
    accessibilityLabel: "Select Mum",
  });
  (press?.props.onPress as () => void)();
  expect(changed).toEqual([true]);
});

test("a button group is M3 Expressive's toggle buttons on Android and the segmented picker on iOS", () => {
  useThemeKind("android");
  const picked: string[] = [];
  const tree = draw(ButtonGroup, {
    label: "Plan",
    options: SORTS,
    selected: "newest",
    onSelect: (key: string) => picked.push(key),
  });
  const buttons = nodes(tree, "ToggleButton");
  expect(buttons.map((button) => button.props.checked)).toEqual([false, true]);
  expect(nodes(tree, "Row")[0]?.props.horizontalArrangement).toEqual({
    spacedBy: 12,
  });
  (buttons[0]?.props.onCheckedChange as () => void)();
  expect(picked).toEqual(["relevance"]);
  useThemeKind("ios-glass");
  expect(
    nodes(
      draw(ButtonGroup, {
        label: "Plan",
        options: SORTS,
        selected: "newest",
        onSelect: noop,
      }),
      "Picker",
    ),
  ).toHaveLength(1);
});

test("the FAB, the loading indicator, the search bar and the snackbar are Material's own on Android", () => {
  useThemeKind("android");
  const fab = draw(Fab, { icon: "add", label: "New chat", onPress: noop });
  expect(nodes(fab, "FloatingActionButton")).toHaveLength(1);
  const extended = draw(Fab, {
    icon: "add",
    label: "New chat",
    extended: true,
    onPress: noop,
  });
  expect(text(nodes(extended, "ExtendedFloatingActionButton")[0])).toBe(
    "New chat",
  );
  expect(
    nodes(draw(Loading, { label: "Loading" }), "LoadingIndicator"),
  ).toHaveLength(1);
  expect(
    nodes(
      draw(Loading, { label: "Loading", contained: true }),
      "ContainedLoadingIndicator",
    ),
  ).toHaveLength(1);
  const search = draw(SearchField, {
    placeholder: "Search chats",
    onChange: noop,
  });
  // The search field is the module's 48 dp Material field (§0 R-6), not the 56 dp docked bar.
  expect(nodes(search, "SearchFieldView")[0]?.props.placeholder).toBe(
    "Search chats",
  );
  expect(nodes(search, "DockedSearchBar")).toHaveLength(0);
  const snack = draw(Snackbar, { message: "Saved" });
  expect(nodes(snack, "SnackbarHost")).toHaveLength(1);
  expect(nodes(snack, "ComposeSnackbar")[0]?.props.containerColor).toBe(
    env.theme.tokens.primary,
  );
  useThemeKind("ios-glass");
  expect(
    draw(Fab, { icon: "add", label: "New chat", onPress: noop }),
  ).toBeNull();
  expect(text(draw(Snackbar, { message: "Saved" }))).toBe("Saved");
  expect(draw(Snackbar, { message: null })).toBeNull();
});
