import { createHash } from "node:crypto";

export function canonicalJson(value: unknown): string {
  const ancestors = new Set<object>();

  function encodeObject(object: r<object>): string {
    if (ancestors.has(object)) throw new TypeError("Cyclic JSON value");
    ancestors.add(object);
    try {
      if (Array.isArray(object)) {
        const items: string[] = [];
        for (const item of object) items.push(encode(item));
        return `[${items.join(",")}]`;
      }
      const prototype = Object.getPrototypeOf(object);
      if (prototype !== Object.prototype && prototype !== null)
        throw new TypeError("Non-JSON object");
      return `{${Object.entries(object)
        .sort(([a]: r<[string, unknown]>, [b]: r<[string, unknown]>) =>
          a < b ? -1 : a > b ? 1 : 0,
        )
        .map(
          ([key, item]: r<[string, unknown]>) =>
            `${JSON.stringify(key)}:${encode(item)}`,
        )
        .join(",")}}`;
    } finally {
      ancestors.delete(object);
    }
  }

  function encode(input: unknown): string {
    if (input === null) return "null";
    if (typeof input === "object") return encodeObject(input);
    if (typeof input === "string" || typeof input === "boolean")
      return JSON.stringify(input);
    if (typeof input === "number" && Number.isFinite(input))
      return JSON.stringify(input);
    throw new TypeError("Non-JSON value");
  }

  return encode(value);
}

export function digest(domain: string, value: unknown): string {
  return createHash("sha256")
    .update(domain)
    .update("\u0000")
    .update(canonicalJson(value))
    .digest("hex");
}
