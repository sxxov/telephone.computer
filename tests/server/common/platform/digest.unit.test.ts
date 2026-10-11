import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { canonicalJson, digest } from "@server/common/platform/digest";

test("canonical JSON sorts object keys recursively without changing input", () => {
  const value = { z: { b: 2, a: 1 }, a: [{ y: false, x: null }] };
  expect(canonicalJson(value)).toBe(
    '{"a":[{"x":null,"y":false}],"z":{"a":1,"b":2}}',
  );
  expect(Object.keys(value)).toEqual(["z", "a"]);
  expect(Object.keys(value.z)).toEqual(["b", "a"]);
});

test("canonical JSON preserves scalar values and array order", () => {
  expect(canonicalJson(['quoted"', 2, true, null])).toBe(
    '["quoted\\\"",2,true,null]',
  );
  expect(canonicalJson(-0)).toBe("0");
  expect(canonicalJson("界")).toBe('"界"');
  expect(canonicalJson({ "10": 10, "2": 2 })).toBe('{"10":10,"2":2}');
  expect(canonicalJson({ "\uE000": 3, "😀": 2, z: 1, ä: 0 })).toBe(
    '{"z":1,"ä":0,"😀":2,"\uE000":3}',
  );
});

test("digest hashes domain NUL and canonical JSON and separates domains", () => {
  const expected = createHash("sha256")
    .update('job\u0000{"a":1,"b":2}')
    .digest("hex");
  expect(digest("job", { b: 2, a: 1 })).toBe(expected);
  expect(digest("job", { a: 1, b: 2 })).toBe(expected);
  expect(digest("other", { a: 1, b: 2 })).not.toBe(expected);
  expect(digest("job", { a: 1, b: 2 })).toMatch(/^[a-f0-9]{64}$/);
});

test("canonical JSON rejects undefined functions and nonfinite values at every depth", () => {
  for (const value of [undefined, () => true, NaN, Infinity, -Infinity]) {
    expect(() => canonicalJson(value)).toThrow(TypeError);
    expect(() => canonicalJson({ nested: value })).toThrow(TypeError);
    expect(() => canonicalJson([value])).toThrow(TypeError);
    expect(() => digest("job", value)).toThrow(TypeError);
  }
});

test("canonical JSON rejects non-JSON types sparse arrays and cycles", () => {
  for (const value of [
    1n,
    Symbol("key"),
    new Date(),
    new Map(),
    new Set(),
    Array(1),
  ]) {
    expect(() => canonicalJson(value)).toThrow(TypeError);
  }
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  expect(() => canonicalJson(cycle)).toThrow("Cyclic JSON value");
});

test("canonical JSON allows repeated noncyclic objects and null prototypes", () => {
  const shared = { a: 1 };
  expect(canonicalJson([shared, shared])).toBe('[{"a":1},{"a":1}]');
  const value: Record<string, unknown> = Object.create(null);
  value.b = 2;
  value.a = 1;
  expect(canonicalJson(value)).toBe('{"a":1,"b":2}');
});
