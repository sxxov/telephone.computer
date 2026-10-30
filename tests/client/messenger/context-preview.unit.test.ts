import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The app's long-press preview module (UL-07b, iOS only). Its Swift is
// compiled only in a device build, so these tests hold the parts the
// TypeScript view and the Swift view must agree on: the view's native name,
// every prop, event and action field, and the preview parameters that remove
// the lifted preview's shadow. A prop the Swift does not declare is dropped
// without a word on the device.

// Tests reach the app's modules by path, as the native stand-ins do
// (ui-native.support.ts); the samples are typed by the module's own props.
type ContextPreviewProps =
  import("../../../packages/client/messenger/modules/context-preview/types").ContextPreviewProps;
type ContextAction =
  import("../../../packages/client/messenger/modules/context-preview/types").ContextAction;

/** What the view function returns: the native element it draws. */
type Drawn = { type: unknown; props: Record<string, unknown> };
type Views = {
  ContextPreviewView: (props: r<ContextPreviewProps>) => Drawn;
  contextPreviewAvailable: () => boolean;
  holdMenuMessage: (bottom: number) => void;
  holdsMenuMessage: () => boolean;
  fadeMenuDim: () => void;
  releaseMenuMessage: (now?: boolean) => void;
};

const module = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/modules/context-preview/",
    import.meta.url,
  ),
);
const files = (await readdir(join(module, "ios"))).filter((name) =>
  name.endsWith(".swift"),
);
const swift = (
  await Promise.all(
    files.sort().map((name) => readFile(join(module, "ios", name), "utf8")),
  )
).join("\n");
/** The fields of one record of the Swift. */
const fieldsOf = (record: string) =>
  [
    ...(swift.match(
      new RegExp(`struct ${record}: Record \\{[^}]*\\}`, "u"),
    ) ?? [""])[0]!.matchAll(/@Field var (\w+)/gu),
  ].map((match) => match[1]);
const ignore = () => undefined;

test("every prop, event and action field is read by the Swift view", () => {
  const props: Omit<Required<ContextPreviewProps>, "children" | "style"> = {
    actions: [],
    cornerRadii: { topLeft: 18, topRight: 18, bottomRight: 6, bottomLeft: 18 },
    attachedId: "reactions:m1",
    clearOfId: "composer-dock",
    onActionChosen: ignore,
  };
  expect(swift).toContain('Name("ContextPreview")');
  for (const key of Object.keys(props))
    expect(swift).toContain(
      key.startsWith("on") ? `Events("${key}")` : `Prop("${key}")`,
    );
  const action: Required<ContextAction> = {
    key: "delete",
    title: "Delete",
    systemImage: "trash",
    emoji: "👍",
    destructive: true,
    disabled: false,
    picked: false,
    detail: "Yours",
    group: "end",
    groupTitle: "Memories",
  };
  expect(fieldsOf("ContextAction")).toEqual(Object.keys(action));
  // The four corners of the lifted content, in the order React Native names them.
  expect(fieldsOf("PreviewCorners")).toEqual(Object.keys(props.cornerRadii));
});

test("the menu draws groups as inline sections, a picked mark, disabled items and a second line", () => {
  // A group of neighbouring items is one inline section under its title, which the system sets apart with a divider.
  expect(swift).toContain('title: first.groupTitle ?? ""');
  expect(swift).toContain(".displayInline");
  expect(swift).toContain("items[index].group == group");
  expect(swift).toContain("attributes.insert(.disabled)");
  expect(swift).toContain("attributes.insert(.destructive)");
  expect(swift).toContain("state: item.picked ? .on : .off");
  expect(swift).toContain("subtitle: item.detail");
});

test("an action with an emoji is a reaction of the palette; the others are the menu's items (AD2-12)", () => {
  expect(swift).toContain("var isReaction: Bool");
  expect(swift).toContain("actions.filter { !$0.isReaction }.map(\\.item)");
  expect(swift).toContain("actions.filter(\\.isReaction).map(\\.reaction)");
  // The palette is not a section of the menu any more.
  expect(swift).not.toContain(".displayAsPalette");
});

test("the reactions are their own glass capsule directly above the lifted message, inside the overlay, so a tap on one reaches it (AD2-12)", () => {
  expect(swift).toContain("UIGlassEffect(style: .regular)");
  expect(swift).toContain("capsule.cornerConfiguration = .capsule()");
  // The palette keeps to the message's side, and its glyphs are touch targets of 44 points.
  expect(swift).toContain("from.midX > window.bounds.midX");
  expect(swift).toContain("button.widthAnchor.constraint(equalToConstant: 44)");
  // A reaction's emoji keeps its colours: it is drawn as text, not as a template image.
  expect(swift).toContain("UIFont.systemFont(ofSize: 28)");
  // Choosing one reports its key and ends the menu.
  expect(swift).toContain("self?.onChosen(reaction.key)");
});

test("the menu is a glass card directly below the message, the app's own: the system opens its context menu only beside the preview it lifts, with the reactions in it (AD2-12)", () => {
  expect(swift).toContain("final class MenuCard: UIVisualEffectView");
  expect(swift).toContain("UIGlassEffect(style: .regular)");
  // Its rows are controls a screen reader reads by their words, a section is set apart by a hairline, under its title.
  expect(swift).toContain("accessibilityLabel = [item.title, item.detail]");
  expect(swift).toContain("final class MenuDivider");
  expect(swift).toContain("final class MenuSectionTitle");
  // Its exact height is known before anything moves, so the stack fits the safe area to the point.
  expect(swift).toContain("card?.fittedSize()");
  expect(swift).toContain("controller.view.safeAreaInsets.top");
  expect(swift).toContain("window.safeAreaInsets.bottom");
  // Choosing a row reports its key and ends the menu; a tap outside ends it too.
  expect(swift).toContain("card.onChosen = { [weak self] key in");
  expect(swift).toContain("@objc private func tappedOutside() { finish() }");
  // Neither the system's own menu nor a window of its own is in use any more.
  expect(swift).not.toContain("MenuAnchor");
  expect(swift).not.toContain("UIWindow(");
});

test("an item without a symbol keeps the column of the others' symbols with an empty image, so a menu has one leading edge (AD0-21)", () => {
  expect(swift).toContain("items.contains { $0.systemImage != nil }");
  expect(swift).toContain(
    "item.systemImage.flatMap { UIImage(systemName: $0) } ?? (reservesImage ? emptyImage : nil)",
  );
  expect(swift).toContain("UIGraphicsImageRenderer(size: size).image { _ in }");
});

test("the page behind the menu is dimmed as the system's own menu dims it, with no blur (AD0-20, AD2-12)", () => {
  // Measured on the simulator (UL-52): the system's menu leaves the page sharp under a plain black dim, 20% in light and 47% in dark; its lifted message is 9.5% larger.
  expect(swift).toContain(
    "UIColor.black.withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.47 : 0.2)",
  );
  expect(swift).toContain("self.dim.backgroundColor = self.dimColor");
  expect(swift).toContain("private let lift: CGFloat = 1.095");
  // The page is never blurred: the one blur is the capsule's own material, under its glass (AD4-2).
  expect(swift.match(/UIBlurEffect/gu)?.length ?? 0).toBe(1);
});

test("the capsule takes the card's frosted material, and the capsule and the card align to the message as it is lifted (AD4-2)", () => {
  // Clear glass let the message behind it read through: a blur under the glass turns what lies there into tone.
  expect(swift).toContain(
    "UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))",
  );
  const palette = swift.slice(swift.indexOf("private func makePalette"));
  expect(palette.indexOf("holder.addSubview(blur)")).toBeLessThan(
    palette.indexOf("holder.addSubview(capsule)"),
  );
  // The message is placed at its lifted size, and both pieces align to that rectangle's leading edge (trailing for the person's own), not to its layout frame: the lift is about its centre, which put them 13 pt inside the message.
  expect(swift).toContain(
    "let size = CGSize(width: from.width * lift, height: from.height * lift)",
  );
  expect(swift).toContain(
    "let at = trailing ? message.maxX - width : message.minX",
  );
  expect(swift).toContain("y: message.minY - gap - paletteSize.height");
  expect(swift).toContain("y: message.maxY + hang + cardGap");
  expect(swift).not.toContain("keepInside");
});

test("what lies with the message (its reactions' capsule) is lifted with it and hidden with the original, and the card opens under it (AD5-9)", () => {
  // The view is found by the name the screen gave it, outside the lifted bubble.
  expect(swift).toContain("view(withNativeId: attachedId)");
  expect(swift).toContain('Prop("attachedId")');
  expect(swift).toContain("private var liftedAttachment: UIView?");
  expect(swift).toContain("attachment?.alpha = 0");
  expect(swift).toContain("attachment?.alpha = 1");
  // It keeps its place on the message, scaled with it: the same lift as the message's, from the message's own corner.
  expect(swift).toContain(
    "x: message.minX + (own.minX - from.minX) * lift, y: message.minY + (own.minY - from.minY) * lift",
  );
  expect(swift).toContain(
    "copy.transform = CGAffineTransform(scaleX: self.lift, y: self.lift)",
  );
  // The card stands under the capsule, and the room under the message counts what the capsule hangs.
  expect(swift).toContain(
    "let below = hang + (card == nil ? 0 : cardGap + cardSize.height)",
  );
  // The card starts as far under the preview as the system's does (AD4-14).
  expect(swift).toMatch(/private let cardGap: CGFloat = 16\.8/u);
});

test("the lifted group stays above the composer's dock: the preview and the capsule move up when the card would reach it (AD5-11)", () => {
  expect(swift).toContain('Prop("clearOfId")');
  expect(swift).toContain("view(withNativeId: clearOfId)");
  expect(swift).toContain("floor.convert(floor.bounds, to: window).minY - 8");
  expect(swift).toContain("let bottom = bottomLimit()");
  expect(swift).toContain("let over = y + size.height + below - bottom");
  expect(swift).toContain("if over > 0 { y = max(top, y - over) }");
});

test("a section's title sits right under the divider's own room and 13 pt above the first item, as the system's does (AD4-14)", () => {
  const metrics = (name: string) =>
    new RegExp(`static let ${name}: CGFloat = ([0-9.]+)`, "u").exec(swift)?.[1];
  expect(metrics("titleAbove")).toBe("1");
  expect(metrics("titleBelow")).toBe("13");
});

test("a touch that begins on the capsule or the card is theirs: the overlay's tap that closes the menu ignores it, so a row's choice reaches the app (Forward and Select text only closed the menu)", () => {
  expect(swift).toContain("tap.delegate = outside");
  expect(swift).toContain("touch.view?.isDescendant(of: piece) == true");
  expect(swift).toContain("outside.palette = palette");
  expect(swift).toContain("outside.card = card");
  // A screen reader's activation, and an automated tap by name, choose a row as a touch does.
  expect(swift).toContain("override func accessibilityActivate() -> Bool");
  expect(swift).toContain("sendActions(for: .touchUpInside)");
});

test("a card item of several lines sets them on the system's 20 pt pitch, a second line sits 2.7 pt further under, and a checks-only menu keeps the narrow check column (AD4-14)", () => {
  const metrics = (name: string) =>
    new RegExp(`static let ${name}: CGFloat = ([0-9.]+)`, "u").exec(swift)?.[1];
  expect(metrics("linePitch")).toBe("20");
  expect(metrics("detailGap")).toBe("2.7");
  expect(swift).toContain("paragraph.maximumLineHeight = pitch");
  // The check is centred 27 in and the words start 43 in when no row has a symbol.
  expect(swift).toContain("items.allSatisfy { $0.systemImage == nil }");
  expect(metrics("checkEdge")).toBe("21");
  expect(metrics("checkColumn")).toBe("12");
  expect(metrics("checkGap")).toBe("10");
});

test("the menu card has the system menu's measures (AD2-12, AD0-21)", () => {
  // Taken from the system's own menu on the simulator (UL-52): 250 wide, corners 32, rows 42 tall, the symbol column centred 40 in and the words 65 in, a section's line 24 in from each side with 22 around it, 10 above the first row, a disabled row at 32%, a check in the symbol's column.
  const metrics = (name: string) =>
    new RegExp(`static let ${name}: CGFloat = ([0-9.]+)`, "u").exec(swift)?.[1];
  expect(metrics("width")).toBe("250");
  expect(metrics("radius")).toBe("32");
  expect(metrics("rowHeight")).toBe("42");
  expect(metrics("edge")).toBe("26");
  expect(metrics("symbolColumn")).toBe("28");
  expect(metrics("symbolGap")).toBe("11");
  expect(metrics("sectionInset")).toBe("24");
  expect(metrics("sectionGap")).toBe("22");
  expect(metrics("cardPadding")).toBe("10");
  expect(metrics("disabledAlpha")).toBe("0.32");
  // The check of a picked row stands where its symbol would, about 10 pt wide.
  expect(swift).toContain(
    'item.picked ? UIImage(systemName: "checkmark", withConfiguration: MenuMetrics.checkConfiguration)',
  );
  expect(swift).toContain(
    "UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)",
  );
  expect(swift).not.toContain("let check = UIImageView");
});

test("the content is lifted as a still copy and hidden while the menu is up, so it is not drawn twice (AD0-20)", () => {
  expect(swift).toContain("source.snapshotView(afterScreenUpdates: false)");
  expect(swift).toContain("source.alpha = 0");
  // It comes back when the menu is gone, and when the view leaves the screen with the menu up (no end is reported then).
  expect(swift).toContain("source.alpha = 1");
  expect(swift).toContain("if newWindow == nil { presentation?.cancel() }");
});

test("the lifted copy is clipped to the content's four corner radii, each held to what the content can take (AD0-20)", () => {
  expect(swift).toContain(
    "mask.path = roundedPath(lifted.bounds, shape).cgPath",
  );
  for (const corner of ["topLeft", "topRight", "bottomRight", "bottomLeft"])
    expect(swift).toContain(`min(radii.${corner}, room)`);
});

test("the lifted copy draws no shadow and no background", () => {
  expect(swift).not.toMatch(/shadow(Path|Radius|Opacity|Color)\s*=/u);
  expect(swift).toContain("lifted.layer.mask = mask");
});

/** The module's index with `expo` replaced: the native views asked for, and which native modules the build has. */
async function moduleWith(modules: readonly string[]) {
  const asked: string[] = [];
  const anchor = join(module, "index.tsx");
  await mock.module(realpathSync(Bun.resolveSync("expo", anchor)), () => ({
    requireNativeView: (moduleName: string) => {
      asked.push(moduleName);
      return moduleName;
    },
    requireOptionalNativeModule: (moduleName: string) =>
      modules.includes(moduleName)
        ? {
            name: moduleName,
            holdsMessage: () => true,
            fadeDim: () => asked.push("fade dim"),
            holdMessage: (bottom: number) => asked.push(`hold ${bottom}`),
            releaseMessage: (now: boolean) =>
              asked.push(now ? "release now" : "release"),
          }
        : null,
  }));
  const views = (await import(anchor)) as Views;
  return { asked, views };
}

test("the view draws the module's native view once, with the props it was given", async () => {
  const { asked, views } = await moduleWith(["ContextPreview"]);
  const props = {
    actions: [{ key: "copy", title: "Copy" }],
    cornerRadii: { topLeft: 18, topRight: 18, bottomRight: 6, bottomLeft: 18 },
    onActionChosen: ignore,
    children: null,
  };
  const element = views.ContextPreviewView(props);
  expect(element.type).toBe("ContextPreview");
  expect(element.props).toMatchObject({ cornerRadii: props.cornerRadii });
  views.ContextPreviewView(props);
  expect(asked).toEqual(["ContextPreview"]);
});

test("a build says whether it has the native view, without asking for the view", async () => {
  // A dev client built before the Swift was added has no such module: the menu is the system's own then.
  const without = await moduleWith([]);
  expect(without.views.contextPreviewAvailable()).toBe(false);
  expect(without.asked).toEqual([]);
  const built = await moduleWith(["ContextPreview"]);
  expect(built.views.contextPreviewAvailable()).toBe(true);
  expect(built.asked).toEqual([]);
});

test("Reply keeps the menu's message lifted over the page's dim, which the sheet gives a place and lets go of: the module's two functions, a build without it asks nothing (W4-SHEET-3)", async () => {
  // Swift: Reply is the one action that keeps the copy (the others send it home), the copy springs to a frame the screen names by its bottom edge and
  // fades off its row when it is let go; the row stays hidden under it meanwhile, so the message is drawn once.
  expect(swift).toContain('finish(keepsMessage: key == "reply")');
  expect(swift).toContain("static var holding: MenuPresentation?");
  expect(swift).not.toContain("static weak var holding");
  expect(swift).toContain("func hold(bottom: CGFloat)");
  expect(swift).toContain("func release(now: Bool = false)");
  expect(swift).toContain("overlay.isUserInteractionEnabled = false");
  // The menu's dim stays through Reply and leaves when the page's own is on screen (`fadeDim`, told by the sheet's dim as it mounts), over the same
  // time, so the page is dimmed continuously from the menu to the sheet; any other end of the copy clears it too (W4-SHEET-4).
  expect(swift).toContain("func fadeDim()");
  expect(swift).toContain('Function("fadeDim")');
  const keep = swift.slice(
    swift.indexOf("private func keep()"),
    swift.indexOf("func fadeDim()"),
  );
  expect(keep).not.toContain("self.dim.backgroundColor");
  expect(swift).toContain('Function("holdMessage")');
  expect(swift).toContain('Function("releaseMessage")');
  expect(swift).toContain('Function("holdsMessage")');
  // The row the copy came from is replaced as the sheet opens (its bubble leaves its group): that view leaving the window does not end the copy, only
  // `release` does, and a reply that never gets a place for it lets it go home after a wait.
  const cancel = swift.slice(swift.indexOf("func cancel()"));
  expect(cancel.indexOf("if keeping { return }")).toBeLessThan(
    cancel.indexOf("guard !ended"),
  );
  expect(swift).toContain(
    "if let self, self.keeping, !self.given { self.release() }",
  );
  const built = await moduleWith(["ContextPreview"]);
  expect(built.views.holdsMenuMessage()).toBe(true);
  built.views.holdMenuMessage(572);
  built.views.releaseMenuMessage();
  built.views.releaseMenuMessage(true);
  built.views.fadeMenuDim();
  expect(built.asked).toEqual([
    "hold 572",
    "release",
    "release now",
    "fade dim",
  ]);
  const without = await moduleWith([]);
  expect(without.views.holdsMenuMessage()).toBe(false);
  without.views.holdMenuMessage(572);
  without.views.releaseMenuMessage();
  expect(without.asked).toEqual([]);
});
