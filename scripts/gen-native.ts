import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { nativeBridge } from "@common/contracts/native/bridge";
import { AppError } from "@server/common/platform/errors";
import { generateGo } from "./gen-native-go.js";
import { buildNativeModel } from "./gen-native-model.js";
import { generateTs, type SchemaExport } from "./gen-native-ts.js";

const repository = fileURLToPath(new URL("../", import.meta.url));

/** Generated files, relative to the repository root. */
export const nativeOutputs = {
  go: "packages/client/messenger/modules/connector-runtime/go/mobile/zz_generated.go",
  ts: "packages/client/messenger/src/native/bridge.ts",
  tsCalls: "packages/client/messenger/src/native/bridge-calls.ts",
  tsPlatform: "packages/client/messenger/src/native/bridge-platform.ts",
} as const;

async function schemaExports(): Promise<Map<unknown, SchemaExport>> {
  const directory = join(repository, "packages/common/contracts/native");
  const found = new Map<unknown, SchemaExport>();
  const files = (await readdir(directory))
    .filter((file) => file.endsWith(".ts") && file !== "bridge.ts")
    .sort();
  for (const file of files) {
    const module = `native/${file.slice(0, -3)}`;
    const exports: Record<string, unknown> = await import(
      `@common/contracts/${module}`
    );
    for (const [name, value] of Object.entries(exports))
      if (!found.has(value)) found.set(value, { module, name });
  }
  return found;
}

function exported(
  names: ReadonlyMap<unknown, SchemaExport>,
  schema: unknown,
  where: string,
): SchemaExport {
  const found = names.get(schema);
  if (found === undefined)
    throw new AppError("native_schema_unsupported", {
      cause: new Error(`${where} is not exported from a native contract`),
    });
  return found;
}

/** Generates every native bridge file in memory, formatted as committed. */
export async function generateNativeFiles(): Promise<
  { path: string; content: string }[]
> {
  const names = await schemaExports();
  const methods = (
    registered: r<Record<string, { request: unknown; response: unknown }>>,
  ) =>
    Object.entries(registered).map(([name, method]) => ({
      name,
      request: exported(names, method.request, `${name} request`),
      response: exported(names, method.response, `${name} response`),
    }));
  const ts = generateTs({
    methods: methods(nativeBridge.methods),
    platform: methods(nativeBridge.platform),
    events: Object.entries(nativeBridge.events).map(([name, payload]) => ({
      name,
      payload: exported(names, payload, `${name} payload`),
    })),
  });
  const formatted = async (path: string, content: string) => {
    const filepath = join(repository, path);
    return format(content, { ...(await resolveConfig(filepath)), filepath });
  };
  return [
    {
      path: nativeOutputs.go,
      content: generateGo(buildNativeModel(nativeBridge)),
    },
    {
      path: nativeOutputs.ts,
      content: await formatted(nativeOutputs.ts, ts.bridge),
    },
    {
      path: nativeOutputs.tsCalls,
      content: await formatted(nativeOutputs.tsCalls, ts.calls),
    },
    {
      path: nativeOutputs.tsPlatform,
      content: await formatted(nativeOutputs.tsPlatform, ts.platform),
    },
  ];
}

if (import.meta.main) {
  for (const file of await generateNativeFiles())
    await writeFile(join(repository, file.path), file.content);
  console.log(
    `Native bridge: ${Object.keys(nativeBridge.methods).length} methods and ${Object.keys(nativeBridge.platform).length} platform calls generated`,
  );
}
