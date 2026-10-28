import { ArkErrors, type Type } from "arktype";

/**
 * The schema that ignores undeclared keys, per schema: deriving it walks and rebuilds the whole schema, which cost
 * about 100 ms on a phone for one response, every time it was asked.
 */
const lenient = new WeakMap<Type, Type>();

function lenientOf(schema: Type): Type {
  const known = lenient.get(schema);
  if (known !== undefined) return known;
  const derived = schema.onDeepUndeclaredKey("ignore");
  lenient.set(schema, derived);
  return derived;
}

/**
 * Accepts response additions without typing them. Callers must copy declared
 * fields rather than store or forward the parsed response whole.
 */
export function parseResponse<S extends Type>(
  schema: S,
  data: unknown,
): S["infer"] | ArkErrors | { kind: "unsupported" } {
  const result = lenientOf(schema)(data);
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
