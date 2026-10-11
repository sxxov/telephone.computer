import { ArkErrors, type Type } from "arktype";

/**
 * Accepts response additions without typing them. Callers must copy declared
 * fields rather than store or forward the parsed response whole.
 */
export function parseResponse<S extends Type>(
  schema: S,
  data: unknown,
): S["infer"] | ArkErrors | { kind: "unsupported" } {
  const result = schema.onDeepUndeclaredKey("ignore")(data);
  if (!(result instanceof ArkErrors)) return result;
  if (
    !schema.internal.hasKind("union") ||
    typeof data !== "object" ||
    data === null ||
    !("kind" in data) ||
    typeof data.kind !== "string"
  ) {
    return result;
  }

  const kinds = new Set<string>();
  for (const branch of schema.internal.branches) {
    const kind = branch.hasKind("intersection")
      ? branch.structure?.required?.find(
          (prop: r<{ key: PropertyKey }>) => prop.key === "kind",
        )
      : undefined;
    if (!kind?.value.hasKind("unit") || typeof kind.value.unit !== "string") {
      return result;
    }
    kinds.add(kind.value.unit);
  }
  return kinds.has(data.kind) ? result : { kind: "unsupported" };
}
