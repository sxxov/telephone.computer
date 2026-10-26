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

const SheetHandle = await load(
  "overlays/native/SheetHandle.tsx",
  "SheetHandle",
);

test("a sheet's drag handle is M3's 32 x 4 dp pill in a 48 dp area on Android, and the system's grabber on iOS", () => {
  useThemeKind("android");
  const [area, pill] = nodes(draw(SheetHandle, {}), "View");
  expect(styleOf(area!)).toMatchObject({ height: 48, alignItems: "center" });
  expect(styleOf(pill!)).toMatchObject({
    width: 32,
    height: 4,
    borderRadius: 2,
    backgroundColor: env.theme.color.text.secondary,
  });
  useThemeKind("ios-glass");
  expect(draw(SheetHandle, {})).toBeNull();
});
