import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The app's Material 3 Expressive module (UL-07). Its Kotlin is compiled only
// in a device build, so these tests hold the parts the TypeScript views and
// the Kotlin views must agree on: each view's native name, every prop and
// event name, and every value of a prop that picks a variant. A prop the
// Kotlin does not declare is dropped without a word on the device.

// Tests reach the app's modules by path, as the native stand-ins do
// (ui-native.support.ts); the samples are typed by the module's own props.
type ButtonViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").ButtonViewProps;
type IconButtonViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").IconButtonViewProps;
type MenuButtonProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").MenuButtonProps;
type NativeMenuItem =
  import("../../../packages/client/messenger/modules/material-expressive/types").NativeMenuItem;
type SearchFieldViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").SearchFieldViewProps;

/** What a view function returns: the native element it draws. */
type Drawn = { type: unknown; props: Record<string, unknown> };
type Views = {
  ButtonView: (props: r<ButtonViewProps>) => Drawn;
  IconButtonView: (props: r<IconButtonViewProps>) => Drawn;
  SearchFieldView: (props: r<SearchFieldViewProps>) => Drawn;
};

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/material-expressive/",
    import.meta.url,
  ),
);
const kotlin = join(
  module,
  "android/src/main/java/computer/telephone/material",
);
const read = (name: string) => readFile(join(kotlin, name), "utf8");
const definition = await read("MaterialExpressiveModule.kt");

/** The names a Kotlin props class or record declares (`val name`). */
function declared(source: string, type: string): string[] {
  const body = new RegExp(`class ${type}\\(([\\s\\S]*?)\\) : `, "u").exec(
    source,
  )?.[1];
  return [...(body ?? "").matchAll(/\bval (\w+)/gu)].map(
    (match) => match[1] ?? "",
  );
}

/** The events one view of the module's definition declares. */
function events(view: string): string[] {
  const start = definition.indexOf(`("${view}") {`);
  const end = definition.indexOf("View<", start + 1);
  const block = definition.slice(start, end === -1 ? undefined : end);
  return [...block.matchAll(/val (\w+) by Event</gu)].map(
    (match) => match[1] ?? "",
  );
}

/** A view's props split into Kotlin props and events: every key must be one or the other. */
function expectAgreement(
  view: string,
  source: string,
  type: string,
  props: r<Record<string, unknown>>,
) {
  expect(definition).toContain(`View<${type}>("${view}")`);
  const fields = declared(source, type);
  const handlers = events(view);
  for (const key of Object.keys(props))
    expect(key.startsWith("on") ? handlers : fields).toContain(key);
}

type Values<T extends string> = Record<T, true>;

/** Each value appears quoted in the Kotlin that reads it. */
function expectValues(source: string, values: r<Record<string, true>>) {
  for (const value of Object.keys(values))
    expect(source).toContain(`"${value}"`);
}

const ignore = () => undefined;
const sizes: Values<ButtonViewProps["size"]> = {
  xsmall: true,
  small: true,
  medium: true,
};
const shapes: Values<NonNullable<ButtonViewProps["shape"]>> = {
  round: true,
  square: true,
};

test("a sized button's every prop and value is read by the Kotlin view", async () => {
  const source = await read("Button.kt");
  const props: Required<ButtonViewProps> = {
    label: "Delete",
    variant: "filled",
    size: "small",
    shape: "round",
    icon: "file:///trash.png",
    disabled: false,
    containerColor: "#B3261E",
    contentColor: "#FFFFFF",
    borderColor: "#B3261E",
    onButtonPress: ignore,
  };
  expectAgreement("ButtonView", source, "ButtonProps", props);
  const variants: Values<ButtonViewProps["variant"]> = {
    filled: true,
    tonal: true,
    outlined: true,
    text: true,
  };
  expectValues(source, { ...variants, ...sizes, ...shapes });
});

test("a sized icon button's every prop and value is read by the Kotlin view", async () => {
  const source = await read("IconButton.kt");
  const props: Required<IconButtonViewProps> = {
    icon: "file:///more.png",
    description: "More actions",
    variant: "tonal",
    size: "xsmall",
    width: "wide",
    shape: "square",
    disabled: true,
    containerColor: "#EEEEEE",
    contentColor: "#171717",
    borderColor: "#CCCCCC",
    onButtonPress: ignore,
  };
  expectAgreement("IconButtonView", source, "IconButtonProps", props);
  const variants: Values<IconButtonViewProps["variant"]> = {
    standard: true,
    filled: true,
    tonal: true,
    outlined: true,
  };
  const widths: Values<NonNullable<IconButtonViewProps["width"]>> = {
    narrow: true,
    uniform: true,
    wide: true,
  };
  expectValues(source, { ...variants, ...sizes, ...shapes, ...widths });
});

test("the menu takes icons, checked and destructive items and groups", async () => {
  const source = await read("MenuButton.kt");
  const item: Required<NativeMenuItem> = {
    key: "delete",
    label: "Delete",
    icon: "file:///trash.png",
    checked: false,
    destructive: true,
    group: "danger",
  };
  const fields = declared(source, "MenuEntry");
  for (const key of Object.keys(item)) expect(fields).toContain(key);
  const props: Omit<Required<MenuButtonProps>, "children"> = {
    items: [item],
    description: "More actions",
    containerColor: "#FFFFFF",
    contentColor: "#171717",
    destructiveColor: "#B3261E",
    selectedContainerColor: "#EEEEEE",
    selectedContentColor: "#171717",
    checkIcon: "file:///check.png",
    onItemChosen: ignore,
  };
  expectAgreement("MenuButtonView", source, "MenuButtonProps", props);
  // A checked item is Material's selectable item; groups are Material's menu groups with the gap between them.
  expect(source).toContain("selected = checked");
  expect(source).toContain("MenuDefaults.groupShape(groupIndex, groups.size)");
  expect(source).toContain("MenuDefaults.GroupSpacing");
});

test("the search field's every prop and event is read by the Kotlin view, at 48 dp", async () => {
  const source = await read("SearchField.kt");
  const props: Required<SearchFieldViewProps> = {
    value: "",
    placeholder: "Search chats",
    searchIcon: "file:///search.png",
    clearIcon: "file:///close.png",
    clearDescription: "Clear",
    containerColor: "#EEEEEE",
    contentColor: "#171717",
    placeholderColor: "#666666",
    iconColor: "#171717",
    onQueryChange: ignore,
    onQuerySubmit: ignore,
  };
  expectAgreement("SearchFieldView", source, "SearchFieldProps", props);
  expect(source).toContain("FIELD_HEIGHT = 48.dp");
});

test("each view draws the native view of its own name, with the props it was given", async () => {
  const asked: string[] = [];
  const anchor = join(module, "index.tsx");
  await mock.module(realpathSync(Bun.resolveSync("expo", anchor)), () => ({
    requireNativeView: (moduleName: string, view: string) => {
      asked.push(`${moduleName}.${view}`);
      return view;
    },
  }));
  const views = (await import(anchor)) as Views;
  const element = views.ButtonView({
    label: "Save",
    variant: "tonal",
    size: "medium",
    onButtonPress: ignore,
  });
  expect(element.type).toBe("ButtonView");
  expect(element.props).toMatchObject({ label: "Save", size: "medium" });
  views.ButtonView({
    label: "Again",
    variant: "text",
    size: "xsmall",
    onButtonPress: ignore,
  });
  expect(
    views.IconButtonView({
      icon: "",
      description: "More",
      variant: "standard",
      size: "small",
      onButtonPress: ignore,
    }).type,
  ).toBe("IconButtonView");
  expect(
    views.SearchFieldView({
      value: "",
      placeholder: "Search",
      searchIcon: "",
      clearIcon: "",
      clearDescription: "Clear",
      onQueryChange: ignore,
    }).type,
  ).toBe("SearchFieldView");
  // Each native view is looked up once, from the app's module.
  expect(asked).toEqual([
    "MaterialExpressive.ButtonView",
    "MaterialExpressive.IconButtonView",
    "MaterialExpressive.SearchFieldView",
  ]);
});
