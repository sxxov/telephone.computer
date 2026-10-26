import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DARK_PAINT,
  artModule,
  brandFiles,
  brandSources,
  iconStyles,
  iconSvg,
  parseArt,
  rasterise,
  type Art,
} from "../../scripts/brand-art.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const svgs = {
  mark: await readFile(join(root, brandSources.mark), "utf8"),
  lockup: await readFile(join(root, brandSources.lockup), "utf8"),
};
const mark: Art = parseArt(svgs.mark);
const files = await brandFiles(svgs);

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's header. */
function pngSize(png: r<Uint8Array>): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.slice(0, 8)]).toEqual(SIGNATURE);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** The raw RGBA pixels of an icon's SVG, 1024 x 1024. */
function pixels(style: r<(typeof iconStyles)[keyof typeof iconStyles]>) {
  const rendered = rasterise(iconSvg(mark, style));
  expect(rendered.width).toBe(1024);
  const data = rendered.pixels;
  return {
    at: (x: number, y: number) => [
      ...data.subarray((y * 1024 + x) * 4, (y * 1024 + x) * 4 + 4),
    ],
    /** The bounds of what differs from the canvas, and the farthest such pixel from the centre. */
    ink: () => {
      const canvas = data.subarray(0, 4);
      let [left, top, right, bottom, far] = [1024, 1024, -1, -1, 0];
      for (let y = 0; y < 1024; y += 1)
        for (let x = 0; x < 1024; x += 1) {
          const at = (y * 1024 + x) * 4;
          const difference =
            Math.abs((data[at] ?? 0) - (canvas[0] ?? 0)) +
            Math.abs((data[at + 1] ?? 0) - (canvas[1] ?? 0)) +
            Math.abs((data[at + 2] ?? 0) - (canvas[2] ?? 0)) +
            Math.abs((data[at + 3] ?? 0) - (canvas[3] ?? 0));
          if (difference < 96) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
          far = Math.max(far, Math.hypot(x + 0.5 - 512, y + 0.5 - 512));
        }
      return { left, top, right, bottom, far };
    },
  };
}

test("committed artwork module matches the owner's SVGs; regenerate with `bun run brand:icons`", async () => {
  const module = files.find((file) => file.path === artModule);
  expect(module?.content).toBe(await readFile(join(root, artModule), "utf8"));
});

test("every icon is a 1024 x 1024 PNG on disk, one for each style", async () => {
  const names = Object.keys(iconStyles).sort();
  expect(
    files
      .filter((file) => file.path !== artModule)
      .map((file) => file.path.split("/").at(-1))
      .sort(),
  ).toEqual(names);
  for (const name of names) {
    const committed = await readFile(
      join(root, "packages/client/messenger/assets/brand", name),
    );
    expect(pngSize(committed)).toEqual({ width: 1024, height: 1024 });
  }
  for (const file of files)
    if (file.path !== artModule && typeof file.content !== "string")
      expect(pngSize(file.content)).toEqual({ width: 1024, height: 1024 });
});

test("the parser reads the mark and the lockup as the paths the SVGs hold, in order", () => {
  const lockup = parseArt(svgs.lockup);
  expect([mark.width, mark.height, mark.paths.length]).toEqual([31, 58, 4]);
  expect([lockup.width, lockup.height, lockup.paths.length]).toEqual([
    266, 152, 5,
  ]);
  expect(mark.gradients.map((gradient) => gradient.stops.length)).toEqual([
    2, 2,
  ]);
  expect(lockup.paths[4]?.outline).toBeUndefined();
  expect(lockup.paths[0]?.outline).toEqual({
    stroke: "black",
    width: "0.0548077",
  });
});

test("the parser fails on a shape it would draw wrongly", () => {
  const shape = (
    body: string,
    root = 'width="2" height="2" viewBox="0 0 2 2"',
  ) => `<svg ${root}>${body}</svg>`;
  const path = '<path d="M0 0L1 1" fill="black"/>';
  expect(() => parseArt(shape(`${path}<circle r="1"/>`))).toThrow(
    "brand_svg_unsupported",
  );
  expect(() =>
    parseArt(shape(path, 'width="2" height="2" viewBox="0 0 3 3"')),
  ).toThrow("brand_svg_unsupported");
  expect(() =>
    parseArt(shape('<path d="M0 0" fill="black" opacity="0.5"/>')),
  ).toThrow("brand_svg_unsupported");
  expect(() =>
    parseArt(shape('<path d="M0 0" fill="black" stroke="red"/>')),
  ).toThrow("brand_svg_unsupported");
  expect(() => parseArt(shape(""))).toThrow("brand_svg_unsupported");
});

test("the mark is centred on its drawn bounds and covers the share of the height each icon asks for", () => {
  for (const [name, style] of Object.entries(iconStyles)) {
    const { left, top, right, bottom } = pixels(style).ink();
    expect(Math.abs(left + right + 1 - 1024), name).toBeLessThanOrEqual(2);
    expect(Math.abs(top + bottom + 1 - 1024), name).toBeLessThanOrEqual(2);
    expect(bottom - top + 1, name).toBeCloseTo(style.markHeight * 1024, -1);
  }
});

test("the Android foreground and monochrome marks stay inside the adaptive icon's 66 dp safe circle", () => {
  const safeRadius = (66 / 108) * 512;
  for (const name of [
    "adaptive-foreground.png",
    "adaptive-monochrome.png",
  ] as const)
    expect(pixels(iconStyles[name]).ink().far, name).toBeLessThan(safeRadius);
});

test("the Android icons and the splash are transparent around the mark, the iOS icons opaque", () => {
  for (const name of [
    "adaptive-foreground.png",
    "adaptive-monochrome.png",
    "splash.png",
    "splash-dark.png",
  ] as const)
    expect(pixels(iconStyles[name]).at(2, 2), name).toEqual([0, 0, 0, 0]);
  expect(pixels(iconStyles["icon.png"]).at(2, 2)).toEqual([242, 242, 247, 255]);
  expect(pixels(iconStyles["icon-dark.png"]).at(2, 2)).toEqual([
    28, 28, 30, 255,
  ]);
  expect(pixels(iconStyles["icon-tinted.png"]).at(2, 2)).toEqual([
    0, 0, 0, 255,
  ]);
});

test("the dark icon swaps the mark's black for light grey, the tinted and themed icons use one colour", () => {
  const dark = iconSvg(mark, iconStyles["icon-dark.png"]);
  expect(dark).not.toContain("black");
  expect(dark).toContain("#E5E5EA");
  expect(dark).toContain("url(#paint0_linear_1_11)");
  const tinted = iconSvg(mark, iconStyles["icon-tinted.png"]);
  expect(tinted).not.toContain("url(#paint0");
  // Four white shapes on the one black canvas.
  expect(tinted.match(/fill="#FFFFFF"/g)).toHaveLength(4);
  expect(tinted.match(/fill="#000000"/g)).toHaveLength(1);
  const themed = iconSvg(mark, iconStyles["adaptive-monochrome.png"]);
  expect(themed.match(/fill="#000000"/g)).toHaveLength(4);
});

test("the dark splash is the mark in the dark paint, black and the foot's fade alike, so it shows on a dark page", () => {
  const light = iconSvg(mark, iconStyles["splash.png"]);
  expect(light).toContain("black");
  expect(light).toContain("#444444");
  const dark = iconSvg(mark, iconStyles["splash-dark.png"]);
  expect(dark).not.toContain("black");
  expect(dark).not.toContain("#444444");
  expect(dark).not.toContain("#AAAAAA");
  for (const colour of Object.values(DARK_PAINT))
    expect(dark).toContain(colour);
  expect(dark).toContain("url(#paint0_linear_1_11)");
  expect(DARK_PAINT.black).toBe(iconStyles["icon-dark.png"].black);
  expect(iconStyles["splash-dark.png"].markHeight).toBe(
    iconStyles["splash.png"].markHeight,
  );
});

test("the Logo takes its dark colours from the generated art module, which holds the dark paint of the script", async () => {
  const art = (await import(join(root, artModule))) as {
    DARK_PAINT: Record<string, string>;
  };
  expect(art.DARK_PAINT).toEqual(DARK_PAINT);
  const logo = await readFile(
    join(root, "packages/client/messenger/src/ui/screens/brand/Logo.tsx"),
    "utf8",
  );
  expect(logo).toContain(
    'import { DARK_PAINT, LOCKUP_ART, MARK_ART } from "./logoArt"',
  );
  expect(logo).not.toContain("#E5E5EA");
});
