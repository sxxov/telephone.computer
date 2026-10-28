import { expect, mock, test } from "bun:test";
import { existsSync, realpathSync } from "node:fs";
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
type ChipViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").ChipViewProps;
type ConnectedButtonGroupViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").ConnectedButtonGroupViewProps;
type IconButtonViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").IconButtonViewProps;
type InfoPopoverViewProps =
  import("../../../packages/client/messenger/modules/material-expressive/types").InfoPopoverViewProps;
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
  ChipView: (props: r<ChipViewProps>) => Drawn;
  IconButtonView: (props: r<IconButtonViewProps>) => Drawn;
  InfoPopoverView: (props: r<InfoPopoverViewProps>) => Drawn;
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
    fillWidth: true,
    busy: false,
    description: "Delete the invite",
    containerColor: "#B3261E",
    contentColor: "#FFFFFF",
    disabledContainerColor: "#F5F5F5",
    disabledContentColor: "#999999",
    borderColor: "#B3261E",
    onButtonPress: ignore,
  };
  expectAgreement("ButtonView", source, "ButtonProps", props);
  // The one disabled look is Material's own disabled colours, set by the app (AD0-112): no capsule is drawn behind the button.
  expect(source).toContain("disabledContainerColor = look.disabledContainer");
  expect(source).toContain("disabledContentColor = look.disabledContent");
  // Full width fills the room it is given; busy shows the spinner over the unseen words, which keep the button's width.
  expect(source).toContain("fillMaxWidth()");
  expect(source).toContain("CircularProgressIndicator");
  expect(source).toContain("Modifier.alpha(0f)");
  expect(source).toContain("contentDescription = look.description");
  // One gap between the icon and the words at every size (AD0-19), not each size's own.
  expect(source).toContain("Spacer(Modifier.width(ICON_GAP))");
  expect(source).not.toContain("iconSpacingFor");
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
    busy: true,
    containerColor: "#EEEEEE",
    contentColor: "#171717",
    disabledContainerColor: "#F5F5F5",
    disabledContentColor: "#999999",
    borderColor: "#CCCCCC",
    onButtonPress: ignore,
  };
  expectAgreement("IconButtonView", source, "IconButtonProps", props);
  expect(source).toContain("disabledContainerColor = disabledContainer");
  expect(source).toContain("disabledContentColor = disabledContent");
  // A busy button keeps its fill and says its description; the spinner replaces the icon only.
  expect(source).toContain("CircularProgressIndicator");
  expect(source).toContain("contentDescription = props.description");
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

test("a pill-shaped filter chip has no outline, and every prop and value is read by the Kotlin view", async () => {
  const source = await read("Chip.kt");
  const props: Required<ChipViewProps> = {
    label: "Family",
    count: "7",
    countPending: false,
    icon: "file:///group.png",
    selected: true,
    description: "Family, 7 unread",
    containerColor: "#EEEEEE",
    contentColor: "#171717",
    selectedContainerColor: "#171717",
    selectedContentColor: "#FFFFFF",
    countColor: "#666666",
    onChipPress: ignore,
  };
  expectAgreement("ChipView", source, "ChipProps", props);
  // The count is a slot of its own after the words, in its own tone (AD0-38).
  expect(source).toContain("color = tone");
  expect(source).toContain("Text(text = props.count");
  // A count still on its way is a bar of ink two digits wide, the height of capital letters, in the count's tone (C146).
  expect(source).toContain("if (props.countPending) CountInk(style, ink)");
  // The full shape and no border: an unchosen filter is a quiet fill, the chosen one the accent (R-7).
  expect(source).toContain("shape = CircleShape");
  expect(source).toContain("border = null");
});

test("the menu takes icons, checked, destructive and disabled items, kept room and groups, and a labelled trigger", async () => {
  const source = await read("MenuButton.kt");
  const item: Required<NativeMenuItem> = {
    key: "delete",
    label: "Delete",
    icon: "file:///trash.png",
    checked: false,
    destructive: true,
    group: "danger",
    disabled: true,
    keepsRoom: true,
  };
  const fields = declared(source, "MenuEntry");
  for (const key of Object.keys(item)) expect(fields).toContain(key);
  const props: Omit<Required<MenuButtonProps>, "children"> = {
    items: [item],
    description: "More actions",
    label: "Sort by",
    triggerIcon: "file:///sort.png",
    containerColor: "#FFFFFF",
    contentColor: "#171717",
    destructiveColor: "#B3261E",
    selectedContainerColor: "#EEEEEE",
    selectedContentColor: "#171717",
    checkIcon: "file:///check.png",
    onItemChosen: ignore,
  };
  expectAgreement("MenuButtonView", source, "MenuButtonProps", props);
  // A checked item is Material's selectable item; runs of items are one Material menu group with a divider between them (AD0-25), not a group each with a gap that their shadows fall across.
  expect(source).toContain("selected = checked");
  expect(source).toContain("MenuDefaults.groupShape(0, 1)");
  expect(source).toContain("HorizontalDivider(");
  expect(source).not.toContain("MenuDefaults.GroupSpacing");
  expect(source.match(/DropdownMenuGroup\(/gu)).toHaveLength(1);
  // A disabled item is Material's disabled item; room is kept by a spacer of the icon's size; words make the trigger a button.
  expect(source).toContain("enabled = !item.disabled");
  expect(source).toContain("item.keepsRoom -> ");
  expect(source).toContain("props.label.isEmpty()");
  expect(source).toContain("ExpressiveButton(");
});

test("the search field's every prop and event is read by the Kotlin view, at 48 dp", async () => {
  const source = await read("SearchField.kt");
  const props: Required<SearchFieldViewProps> = {
    value: "",
    placeholder: "Search chats",
    searchIcon: "file:///search.png",
    clearIcon: "file:///close.png",
    clearDescription: "Clear",
    focusRequest: 1,
    leadingDescription: "Close search",
    containerColor: "#EEEEEE",
    contentColor: "#171717",
    placeholderColor: "#666666",
    iconColor: "#171717",
    onQueryChange: ignore,
    onQuerySubmit: ignore,
    onLeadingPress: ignore,
  };
  expectAgreement("SearchFieldView", source, "SearchFieldProps", props);
  expect(source).toContain("FIELD_HEIGHT = 48.dp");
  // The cursor is requested with a counter, so a request made before the field is drawn is not lost.
  expect(source).toContain("LaunchedEffect(props.focusRequest)");
  expect(source).toContain("focusRequester.requestFocus()");
  // The leading glyph is a button only when it has words for a screen reader.
  expect(source).toContain("props.leadingDescription.isEmpty()");
});

test("an icon is drawn again when its uri changes, and the tab row is gone", async () => {
  const source = await read("UriIcon.kt");
  // A produced state keeps its value when its key changes: each uri starts from its own cached bitmap.
  expect(source).toContain(
    "produceState(initialValue = decoded.get(uri), uri)",
  );
  expect(source).toContain("value = decoded.get(uri)");
  expect(existsSync(join(kotlin, "TabRow.kt"))).toBe(false);
  expect(definition).not.toContain("TabRowView");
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
    views.ChipView({
      label: "Family",
      selected: false,
      onChipPress: ignore,
    }).type,
  ).toBe("ChipView");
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
  expect(
    views.InfoPopoverView({
      title: "Sync",
      body: "Words",
      description: "About sync",
      icon: "",
      iconSize: 24,
      clearTop: 0,
    }).type,
  ).toBe("InfoPopoverView");
  // Each native view is looked up once, from the app's module.
  expect(asked).toEqual([
    "MaterialExpressive.ButtonView",
    "MaterialExpressive.ChipView",
    "MaterialExpressive.IconButtonView",
    "MaterialExpressive.SearchFieldView",
    "MaterialExpressive.InfoPopoverView",
  ]);
});

test("a connected button group's every prop and event is read by the Kotlin view, in the connected shapes (AD1-4)", async () => {
  const source = await read("SegmentedControl.kt");
  const props: Required<ConnectedButtonGroupViewProps> = {
    segments: [
      { key: "month", label: "Monthly" },
      { key: "year", label: "Yearly" },
    ],
    selected: "month",
    description: "Billing period",
    containerColor: "#E2E2E2",
    contentColor: "#000000",
    selectedContainerColor: "#111111",
    selectedContentColor: "#FFFFFF",
    onSegmentChosen: ignore,
  };
  expectAgreement(
    "SegmentedControlView",
    source,
    "SegmentedControlProps",
    props,
  );
  // Each segment's own two fields.
  expect(declared(source, "SegmentEntry")).toEqual(["key", "label"]);
  // The group's outer ends stay full in every state and the chosen one is full all round: Material's connected shapes,
  // not the default toggle button's, whose chosen corner is square.
  expect(source).toContain("connectedLeadingButtonShapes()");
  expect(source).toContain("connectedMiddleButtonShapes()");
  expect(source).toContain("connectedTrailingButtonShapes()");
  expect(source).toContain("ButtonGroupDefaults.ConnectedSpaceBetween");
});

test("the module draws the filled paper plane itself, for the send button (AD0-31)", async () => {
  const source = await read("UriIcon.kt");
  expect(source).toContain('"builtin:send"');
  expect(source).toContain("ImageVector.Builder");
});

test("the info popover's every prop is read by the Kotlin view, in Material's rich tooltip that opens below the (i) when the page has no room above it (AD1-20)", async () => {
  const source = await read("InfoPopover.kt");
  const props: Required<InfoPopoverViewProps> = {
    title: "Sync",
    body: "Your phone sends new messages.",
    description: "About sync",
    icon: "file:///info.png",
    iconSize: 24,
    iconColor: "#666666",
    containerColor: "#FFFFFF",
    titleColor: "#171717",
    contentColor: "#666666",
    clearTop: 112,
  };
  expectAgreement("InfoPopoverView", source, "InfoPopoverProps", props);
  // Material's own tooltip box and rich tooltip, not a copy; only the placement is the module's.
  expect(source).toContain("TooltipBox(");
  expect(source).toContain("RichTooltip(");
  expect(source).toContain("rememberRichTooltipPositionProvider(");
  // It keeps Material's place above the (i) unless that reaches into the room the header takes, and then opens below.
  expect(source).toContain("usual.y < clearTop");
  expect(source).toContain("anchorBounds.bottom + spacing");
});
