import { expect, test } from "bun:test";
import {
  draw,
  env,
  mount,
  nodes,
  pressable,
  styleOf,
  symbols,
  useThemeKind,
  type Component,
  type Mounted,
  type Node,
} from "./ui.support";
import { kitModule } from "./ui-kit.support";

// The kit's one search field (ui-library.md §7.4, §0 R-6): its placements on
// both platforms, its one active state, and a controlled query that a native
// field keeping its own text never has undone by a stale echo.

const SearchField = (await kitModule("fields/index.ts"))
  .SearchField as Component;
const { warmNativeSymbols } = (await kitModule("symbols.ts")) as {
  warmNativeSymbols: (
    names: readonly string[],
    size: number,
    color: unknown,
  ) => Promise<void>;
};

const one = (tree: unknown, type: string): Node => {
  const found = nodes(tree, type);
  expect({ type, count: found.length }).toEqual({ type, count: 1 });
  return found[0]!;
};
const call = (node: r<Node>, prop: string, ...args: readonly unknown[]) =>
  (node.props[prop] as (...args: readonly unknown[]) => unknown)(...args);

/** A search field and what it told the screen, in order. */
function searching(
  kind: "ios" | "android",
  extra: r<Record<string, unknown>> = {},
): { field: Mounted; heard: string[]; props: Record<string, unknown> } {
  useThemeKind(kind);
  env.system.os = kind;
  const heard: string[] = [];
  const props = {
    value: "",
    placeholder: "Search chats",
    placement: "inPicker",
    onChange: (query: string) => heard.push(`query ${query}`),
    onSubmit: () => heard.push("submit"),
    onCancel: () => heard.push("cancel"),
    onActiveChange: (active: boolean) => heard.push(`active ${active}`),
    ...extra,
  };
  const field = mount(SearchField, props);
  // React runs a mount's effects before anything is typed.
  field.flush();
  return { field, heard, props };
}

test("under a large title, iOS's search is the bar's own, stacked and kept at rest, and Android draws its 48 dp field in place", () => {
  useThemeKind("ios");
  const ios = draw(SearchField, {
    value: "",
    onChange: () => undefined,
    placeholder: "Search messages and memories",
    placement: "header",
  });
  expect(one(ios, "Stack.SearchBar").props).toMatchObject({
    placeholder: "Search messages and memories",
    placement: "stacked",
    hideWhenScrolling: false,
    obscureBackground: false,
  });
  expect(nodes(ios, "TextInput")).toHaveLength(0);
  for (const placement of ["header", "inSheet", "inPicker"]) {
    useThemeKind("android");
    const android = draw(SearchField, {
      value: "",
      onChange: () => undefined,
      placeholder: "Search",
      placement,
    });
    expect(nodes(android, "Stack.SearchBar")).toHaveLength(0);
    expect(styleOf(one(android, "ComposeHost")).minHeight).toBe(48);
    const field = one(android, "SearchFieldView");
    const { surface, text } = env.theme.color;
    expect(field.props).toMatchObject({
      placeholder: "Search",
      clearDescription: "Clear search",
      containerColor:
        placement === "inSheet" ? surface.modal.inset : surface.screen.inset,
      contentColor: text.primary,
      placeholderColor: text.secondary,
    });
  }
});

test("in a sheet and above a picker, iOS draws the bar's look in place: a 44 pt capsule on the inset fill of its surface, with the magnifier", () => {
  for (const placement of ["inSheet", "inPicker"]) {
    useThemeKind("ios");
    const tree = draw(SearchField, {
      value: "Aisha",
      onChange: () => undefined,
      placeholder: "Search chats",
      placement,
    });
    const input = one(tree, "TextInput");
    expect(input.props).toMatchObject({
      value: "Aisha",
      placeholder: "Search chats",
      returnKeyType: "search",
      clearButtonMode: "while-editing",
    });
    const capsule = nodes(tree, "View").find(
      (node) => styleOf(node).minHeight !== undefined,
    );
    const { surface } = env.theme.color;
    expect(styleOf(capsule!)).toMatchObject({
      minHeight: 44,
      borderRadius: env.theme.radius.control,
      backgroundColor:
        placement === "inSheet" ? surface.modal.inset : surface.screen.inset,
    });
    expect(nodes(tree, "SymbolView")[0]?.props.name).toBeDefined();
    // At rest there is no Cancel.
    expect(nodes(tree, "Pressable")).toHaveLength(0);
  }
});

test("on iOS focusing the field starts search and puts Cancel beside it; Cancel empties the query, ends search and closes the keyboard", () => {
  const { field, heard } = searching("ios", { value: "sat" });
  call(one(field.tree, "TextInput"), "onFocus");
  field.flush();
  call(one(field.tree, "TextInput"), "onFocus");
  call(one(field.tree, "TextInput"), "onChangeText", "satay");
  call(one(field.tree, "TextInput"), "onSubmitEditing");
  call(pressable(field.tree, "Cancel"), "onPress");
  field.flush();
  expect(heard).toEqual([
    "active true",
    "query satay",
    "submit",
    "query ",
    "active false",
    "cancel",
  ]);
  expect(nodes(field.tree, "Pressable")).toHaveLength(0);
});

test("on Android a touch starts search, the back arrow covers the search glyph, and the arrow or Back ends it", async () => {
  useThemeKind("android");
  env.system.os = "android";
  await warmNativeSymbols(
    ["search", "back", "close"],
    24,
    env.theme.tokens.foreground,
  );
  const { field, heard } = searching("android", { value: "mum" });
  expect(String(one(field.tree, "SearchFieldView").props.searchIcon)).toMatch(
    /^search:/,
  );
  expect(symbols(field.tree, "back")).toHaveLength(0);
  const root = nodes(field.tree, "View")[0]!;
  call(root, "onTouchStart");
  field.flush();
  // The back arrow covers the search glyph, in the field's own fill.
  const arrow = pressable(field.tree, "Close search");
  expect(symbols(arrow, "back")).toHaveLength(1);
  expect(styleOf(arrow).backgroundColor).toBe(
    env.theme.color.surface.screen.inset,
  );
  // Back leaves search before it leaves the screen, closing the keyboard as the arrow does.
  expect(env.native.back).toHaveLength(1);
  env.native.events.length = 0;
  expect(env.native.back[0]?.()).toBe(true);
  expect(env.native.events).toEqual(["keyboard dismissed"]);
  field.flush();
  expect(env.native.back).toHaveLength(0);
  call(root, "onTouchStart");
  field.flush();
  env.native.events.length = 0;
  call(pressable(field.tree, "Close search"), "onPress");
  field.flush();
  expect(env.native.events).toEqual(["keyboard dismissed"]);
  expect(heard).toEqual([
    "active true",
    "query ",
    "active false",
    "cancel",
    "active true",
    "query ",
    "active false",
    "cancel",
  ]);
  env.system.os = "ios";
});

test("on Android typing starts search too, and the search key submits", () => {
  const { field, heard } = searching("android");
  call(one(field.tree, "SearchFieldView"), "onQueryChange", {
    nativeEvent: { query: "a" },
  });
  call(one(field.tree, "SearchFieldView"), "onQuerySubmit");
  expect(heard).toEqual(["query a", "active true", "submit"]);
  env.system.os = "ios";
});

test("Android's field keeps what was typed: a stale echo of the query is never written to it, and the app's own query is", () => {
  const { field, props } = searching("android");
  const view = () => one(field.tree, "SearchFieldView");
  const report = (query: string) =>
    call(view(), "onQueryChange", { nativeEvent: { query } });
  report("a");
  report("ab");
  field.update({ ...props, value: "a" });
  field.flush();
  expect(view().props.value).toBe("");
  field.update({ ...props, value: "ab" });
  field.flush();
  expect(view().props.value).toBe("ab");
  // A recent search chosen, then an empty query: the app's own values are written.
  field.update({ ...props, value: "satay" });
  field.flush();
  expect(view().props.value).toBe("satay");
  field.update({ ...props, value: "" });
  field.flush();
  expect(view().props.value).toBe("");
  env.system.os = "ios";
});

test("iOS's bar search reports focus, typing, the search key and Cancel, and the app's own query is written to the bar but its echo is not", () => {
  const { field, heard, props } = searching("ios", { placement: "header" });
  const bar = () => one(field.tree, "Stack.SearchBar");
  const written: string[] = [];
  (bar().props.ref as { current: unknown }).current = {
    setText: (text: string) => written.push(text),
  };
  call(bar(), "onFocus");
  call(bar(), "onChangeText", { nativeEvent: { text: "sa" } });
  field.update({ ...props, value: "sa" });
  field.flush();
  call(bar(), "onSearchButtonPress", { nativeEvent: { text: "sa" } });
  field.update({ ...props, value: "satay" });
  field.flush();
  call(bar(), "onCancelButtonPress");
  expect(written).toEqual(["satay"]);
  expect(heard).toEqual([
    "active true",
    "query sa",
    "submit",
    "query ",
    "active false",
    "cancel",
  ]);
});
