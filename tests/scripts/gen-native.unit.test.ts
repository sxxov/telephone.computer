import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type } from "arktype";
import {
  generateNativeFiles,
  nativeOutputs,
} from "../../scripts/gen-native.js";
import { generateGo } from "../../scripts/gen-native-go.js";
import {
  buildNativeModel,
  goFieldName,
  type NativeRegistry,
} from "../../scripts/gen-native-model.js";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("committed native bridge files match the contracts; regenerate with `bun scripts/gen-native.ts`", async () => {
  const files = await generateNativeFiles();
  expect(files.map((file) => file.path).sort()).toEqual(
    Object.values(nativeOutputs).sort(),
  );
  for (const file of files)
    expect(await readFile(join(root, file.path), "utf8")).toBe(file.content);
});

function registry(
  request: r<NativeRegistry["methods"][string]["request"]>,
): NativeRegistry {
  return {
    methods: { probe: { request, response: type({ ok: "boolean" }) } },
    events: {},
    types: {},
    constants: {},
  };
}

test("the generator refuses schemas the Go dispatcher cannot express", () => {
  const network = type("'whatsapp'");
  for (const request of [
    type({ "+": "reject", network, value: "string | number" }),
    type({ "+": "reject", network, "value?": type("string").or("null") }),
    type({ "+": "reject", network, value: "number" }),
    type({ "+": "reject", network, pair: ["string", "string"] }),
    type({ network, value: "string" }),
    type({ "+": "reject", value: "string" }),
  ])
    expect(() => generateGo(buildNativeModel(registry(request)))).toThrow();
});

test("the generator names Go fields with initialisms and reuses named shapes", () => {
  expect(
    ["connectionId", "chatKeys", "ids", "idle", "messageIdHash"].map(
      goFieldName,
    ),
  ).toEqual(["ConnectionID", "ChatKeys", "Ids", "Idle", "MessageIDHash"]);
  const item = type({ name: "string" });
  const model = buildNativeModel({
    methods: {
      probe: {
        request: type({ "+": "reject", network: "'whatsapp'" }),
        response: type({ first: item, rest: item.array() }),
      },
    },
    events: {},
    types: { namedItem: item },
    constants: { probeMax: 3 },
  });
  expect(model.structs.map((struct) => struct.name)).toEqual([
    "namedItem",
    "probeRequest",
    "probeResponse",
  ]);
  expect(model.constants).toEqual([{ name: "probeMax", value: 3 }]);
});
