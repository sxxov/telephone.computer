import { expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateContractSnapshots,
  withMarker,
} from "../../../scripts/contract-snapshots.js";

const directory = fileURLToPath(
  new URL("../../../packages/common/contracts/snapshots/", import.meta.url),
);

test("every exported contract schema matches its committed JSON Schema snapshot", async () => {
  const generated = await generateContractSnapshots();
  const committed = (await readdir(directory, { recursive: true }))
    .filter((path) => path.endsWith(".json"))
    .map((path) => path.replaceAll("\\", "/"))
    .sort();
  expect(committed).toEqual(
    Object.keys(generated)
      .map((name) => `${name}.json`)
      .sort(),
  );
  for (const [name, schemas] of Object.entries(generated)) {
    expect(await readFile(join(directory, `${name}.json`), "utf8")).toBe(
      `${JSON.stringify(schemas, null, 2)}\n`,
    );
  }
});

test("unjsonifiable markers merge, sort and deduplicate existing codes", () => {
  const base = {
    type: "string",
    "x-unjsonifiable": ["predicate", "morph", "predicate"],
  } as const;
  expect(withMarker(base, "date")).toEqual({
    type: "string",
    "x-unjsonifiable": ["date", "morph", "predicate"],
  });
  expect(base["x-unjsonifiable"]).toEqual(["predicate", "morph", "predicate"]);
});

test("unjsonifiable markers preserve a structural base and do not duplicate a code", () => {
  expect(
    withMarker(withMarker({ type: "string" }, "predicate"), "predicate"),
  ).toEqual({
    type: "string",
    "x-unjsonifiable": ["predicate"],
  });
});
