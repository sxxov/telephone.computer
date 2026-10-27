import { expect, test } from "bun:test";
import {
  draw,
  env,
  mount,
  nodes,
  pressable,
  styleOf,
  text,
  useThemeKind,
  type Component,
  type Mounted,
  type Node,
} from "./ui.support";
import { warmRoles } from "./ui-glyph.support";
import { kitModule } from "./ui-kit.support";
import { searchBarFill } from "./ui-ios-search.support";

// The kit's one search field (ui-library.md §7.4, §0 R-6): its placements on
// both platforms, its one active state, and a controlled query that a native
// field keeping its own text never has undone by a stale echo.

const SearchField = (await kitModule("fields/index.ts"))
  .SearchField as Component;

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
    // The same flat fill as the fields drawn in place, never a rimmed glass capsule beside them (AD0-1).
    barTintColor: env.theme.color.surface.screen.inset,
    textColor: env.theme.color.text.primary,
    // The caret and the close button are the text's colour, never the system's blue (AD1-1).
    tintColor: env.theme.color.text.primary,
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
    // The magnifier is the bar's own: the `field` role's size and weight, at the start of the 22 pt column (AD4-4).
    const magnifier = nodes(tree, "SymbolView")[0]!;
    expect(styleOf(magnifier)).toMatchObject({ width: 20.4, height: 20.4 });
    expect(magnifier.props.weight).toBe("medium");
    const column = nodes(tree, "View").find(
      (node) =>
        styleOf(node).width === 22 && styleOf(node).alignItems === "flex-start",
    );
    expect(column).toBeDefined();
    // At rest there is no Cancel.
    expect(nodes(tree, "Pressable")).toHaveLength(0);
    // Empty, the kit draws the placeholder on one line, ending in an ellipsis at any text size (AD0-82).
    const empty = draw(SearchField, {
      value: "",
      onChange: () => undefined,
      placeholder: "Search messages and memories",
      placement,
    });
    const words = nodes(empty, "Text").find(
      (node) => text(node) === "Search messages and memories",
    );
    expect(words?.props.numberOfLines).toBe(1);
    // The secondary role, the system search field's own placeholder grey, the same as the header's (AD2-15).
    expect(styleOf(words!).color).toBe(env.theme.color.text.secondary);
    expect(one(empty, "TextInput").props.placeholderTextColor).toBe(
      "transparent",
    );
    expect(
      nodes(tree, "Text").some((node) => text(node) === "Search chats"),
    ).toBe(false);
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

test("on Android a touch starts search, the field's leading glyph becomes the back arrow, and the arrow or Back ends it", async () => {
  useThemeKind("android");
  env.system.os = "android";
  await warmRoles(["search", "back", "close"], env.theme.color.text.primary);
  const { field, heard } = searching("android", { value: "mum" });
  expect(String(one(field.tree, "SearchFieldView").props.searchIcon)).toMatch(
    /^search:/,
  );
  // At rest the leading glyph is a plain search icon: no spoken button.
  expect(one(field.tree, "SearchFieldView").props.leadingDescription).toBe(
    undefined,
  );
  const root = nodes(field.tree, "View")[0]!;
  call(root, "onTouchStart");
  field.flush();
  // The module draws the back arrow as the leading glyph, a button named for leaving search.
  const arrow = one(field.tree, "SearchFieldView");
  expect(String(arrow.props.searchIcon)).toMatch(/^arrow_back:/);
  expect(arrow.props.leadingDescription).toBe("Close search");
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
  call(one(field.tree, "SearchFieldView"), "onLeadingPress");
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

/**
 * Android's module field as its Kotlin draws it (SearchField.kt): it keeps
 * its own text and reports each letter; it takes its `value` prop only when
 * the prop changes and differs from that text (`LaunchedEffect`), and starts
 * afresh from the prop under a new key. What the app renders reaches it only
 * at `land()`: under load the person types ahead of the JS thread.
 */
function moduleField(field: r<Mounted>) {
  const view = () => one(field.tree, "SearchFieldView");
  const keyOf = (node: r<Node>) => (node as { key?: unknown }).key;
  let text = String(view().props.value);
  let prop = text;
  let key = keyOf(view());
  return {
    type(letters: string) {
      for (const letter of letters) {
        text += letter;
        call(view(), "onQueryChange", { nativeEvent: { query: text } });
      }
    },
    land() {
      const next = String(view().props.value);
      if (keyOf(view()) !== key) {
        key = keyOf(view());
        text = next;
      } else if (next !== prop && next !== text) text = next;
      prop = next;
    },
    get text() {
      return text;
    },
  };
}

test("Android's field keeps every letter typed faster than the app echoes them: no echo is written back, however late, and the app's own query is", () => {
  const { field, heard, props } = searching("android");
  const native = moduleField(field);
  const typed = () =>
    heard
      .filter((line) => line.startsWith("query "))
      .map((line) => line.slice("query ".length));
  const render = (value: string) => {
    field.update({ ...props, value });
    field.flush();
  };
  // The app echoes the query it heard `back` reports ago: its render reaches the field after the next letters.
  const echo = (back = 0) => render(typed().at(-1 - back) ?? "");
  native.type("l");
  echo();
  native.type("y");
  native.land();
  native.type("c");
  echo(1);
  native.land();
  native.type("h");
  echo(1);
  echo();
  native.type("ee");
  native.land();
  echo(1);
  native.land();
  echo();
  native.land();
  expect(native.text).toBe("lychee");
  expect(typed()).toEqual(["l", "ly", "lyc", "lych", "lyche", "lychee"]);
  // The app's own query between letters (a recent search chosen) is written, and typing goes on from it.
  render("satay");
  native.land();
  expect(native.text).toBe("satay");
  native.type("s");
  native.land();
  echo();
  native.land();
  expect(native.text).toBe("satays");
  // The same recent search again: the prop cannot carry it, so the field is drawn afresh with it.
  render("satay");
  native.land();
  expect(native.text).toBe("satay");
  render("");
  native.land();
  expect(native.text).toBe("");
  env.system.os = "ios";
});

test("on Android leaving search draws the field afresh once, empty, which drops its focus", () => {
  const { field, props } = searching("android");
  const native = moduleField(field);
  call(nodes(field.tree, "View")[0]!, "onTouchStart");
  field.flush();
  native.type("mum");
  field.update({ ...props, value: "mum" });
  field.flush();
  const key = (one(field.tree, "SearchFieldView") as { key?: unknown }).key;
  call(one(field.tree, "SearchFieldView"), "onLeadingPress");
  field.update({ ...props, value: "" });
  field.flush();
  native.land();
  expect(native.text).toBe("");
  expect((one(field.tree, "SearchFieldView") as { key?: unknown }).key).toBe(
    String(Number(key) + 1),
  );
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

const { useSearchHandle } = (await kitModule("fields/index.ts")) as {
  useSearchHandle: () => { focus: () => void; blur: () => void };
};

/** A screen holding a field by its handle: the handle it made is in `held`. */
function handled(kind: "ios" | "android", placement: string) {
  const held: { focus: () => void; blur: () => void }[] = [];
  const heard: string[] = [];
  const Screen = () => {
    const handle = useSearchHandle();
    held.push(handle);
    return SearchField({
      value: "",
      placeholder: "Search messages and memories",
      placement,
      onChange: () => undefined,
      onActiveChange: (active: boolean) => heard.push(`active ${active}`),
      handle,
    });
  };
  useThemeKind(kind);
  env.system.os = kind;
  const screen = mount(Screen as Component, {});
  return { screen, heard, held, handle: () => held.at(-1)! };
}

test("a screen starts search from outside the field by its handle: iOS's bar is focused once it attaches, and the handle takes its keyboard away", () => {
  const { screen, held, handle } = handled("ios", "header");
  const done: string[] = [];
  // Asked before the bar is there (a link to /search), the focus waits for it.
  handle().focus();
  screen.flush();
  const ref = one(screen.tree, "Stack.SearchBar").props.ref as {
    current: unknown;
  };
  const bar = {
    focus: () => done.push("focus"),
    blur: () => done.push("blur"),
    setText: () => undefined,
  };
  ref.current = bar;
  expect(done).toEqual(["focus"]);
  // The navigator attaches the same bar again when its options change: it is not focused again.
  ref.current = bar;
  expect(done).toEqual(["focus"]);
  handle().focus();
  handle().blur();
  expect(done).toEqual(["focus", "focus", "blur"]);
  // The same handle is kept for the screen's life.
  screen.update({});
  expect(held.length).toBeGreaterThan(1);
  expect(held.every((made) => made === held[0])).toBe(true);
});

test("on Android the handle starts search and asks the module's field for the cursor, once for each ask, and not again when the field is drawn afresh", () => {
  const { screen, heard, handle } = handled("android", "header");
  const asks = () => one(screen.tree, "SearchFieldView").props.focusRequest;
  // Asked before the field's effects ran (a link to /search): the request is not lost, it is the field's prop.
  screen.flush();
  expect(asks()).toBe(0);
  handle().focus();
  screen.flush();
  expect(heard).toEqual(["active true"]);
  expect(asks()).toBe(1);
  handle().focus();
  screen.flush();
  expect(asks()).toBe(2);
  // Leaving search draws the field afresh, which must not take the cursor back.
  call(one(screen.tree, "SearchFieldView"), "onLeadingPress");
  screen.flush();
  expect(asks()).toBe(0);
  handle().focus();
  screen.flush();
  expect(asks()).toBe(3);
  env.system.os = "ios";
});

test("the in-place iOS search field grows with the text as the bar's own does, so one page has one search height at the largest size (AD0-1)", () => {
  useThemeKind("ios");
  env.window.fontScale = 1.35;
  const tree = draw(SearchField, {
    value: "",
    onChange: () => undefined,
    placeholder: "Search chats",
    placement: "inPicker",
  });
  const capsule = nodes(tree, "View").find(
    (node) => styleOf(node).minHeight !== undefined,
  );
  expect(styleOf(capsule!).minHeight).toBeCloseTo(44 * 1.35, 5);
  env.window.fontScale = 1;
});

test("a native observer keeps the bar's field on the kit's fill whenever the system draws over it, and a build without the module draws the bar as before (AD1-1, AD1-26)", () => {
  const props = {
    value: "",
    onChange: () => undefined,
    placeholder: "Search chats",
    placement: "header",
  };
  useThemeKind("ios");
  const ios = draw(SearchField, props);
  const observer = one(ios, "SearchBarFillView");
  expect(observer.props).toMatchObject({
    fill: env.theme.color.surface.screen.inset,
    pointerEvents: "none",
  });
  // It draws nothing and takes no room beside the bar.
  expect(styleOf(observer)).toMatchObject({
    position: "absolute",
    width: 0,
    height: 0,
  });
  // The bar is still given the fill, for a build that has no observer.
  searchBarFill.available = false;
  const without = draw(SearchField, props);
  expect(nodes(without, "SearchBarFillView")).toHaveLength(0);
  expect(one(without, "Stack.SearchBar").props.barTintColor).toBe(
    env.theme.color.surface.screen.inset,
  );
  searchBarFill.available = true;
  useThemeKind("android");
  expect(nodes(draw(SearchField, props), "SearchBarFillView")).toHaveLength(0);
});
