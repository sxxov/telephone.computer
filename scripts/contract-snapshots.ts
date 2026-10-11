import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Type, type JsonSchema } from "arktype";

const repository = fileURLToPath(new URL("../", import.meta.url));
const sourceDirectory = join(repository, "packages/common/contracts");
const snapshotDirectory = join(
  repository,
  "packages/common/contracts/snapshots",
);

type MarkedSchema = JsonSchema & { "x-unjsonifiable": string[] };

export function withMarker(
  base: r<JsonSchema & { "x-unjsonifiable"?: readonly string[] }>,
  code: string,
): MarkedSchema {
  return {
    ...base,
    "x-unjsonifiable": [
      ...new Set([...(base["x-unjsonifiable"] ?? []), code]),
    ].sort(),
  };
}

export async function generateContractSnapshots(): Promise<
  Record<string, Record<string, JsonSchema>>
> {
  const modules = (await readdir(sourceDirectory, { recursive: true }))
    .filter((path) => path.endsWith(".ts") && !path.endsWith(".d.ts"))
    .sort();
  const snapshots: Record<string, Record<string, JsonSchema>> = {};
  for (const path of modules) {
    const name = path.slice(0, -3).replaceAll("\\", "/");
    const exports: Record<string, unknown> = await import(
      `@common/contracts/${name}`
    );
    const schemas: Record<string, JsonSchema> = {};
    for (const key of Object.keys(exports).sort()) {
      const schema = exports[key];
      if (schema instanceof Type) {
        schemas[key] = schema.toJsonSchema({
          fallback: {
            default: (ctx: r<{ base: JsonSchema; code: string }>) =>
              withMarker(ctx.base, ctx.code),
          },
        });
      }
    }
    snapshots[name] = schemas;
  }
  return snapshots;
}

if (import.meta.main) {
  const snapshots = await generateContractSnapshots();
  let schemaCount = 0;
  let markedCount = 0;
  for (const [name, schemas] of Object.entries(snapshots)) {
    const path = join(snapshotDirectory, `${name}.json`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(schemas, null, 2)}\n`);
    for (const schema of Object.values(schemas)) {
      schemaCount += 1;
      if (JSON.stringify(schema).includes('"x-unjsonifiable"'))
        markedCount += 1;
    }
  }
  console.log(
    `Contract snapshots: ${schemaCount} schemas; ${markedCount} marked`,
  );
}
