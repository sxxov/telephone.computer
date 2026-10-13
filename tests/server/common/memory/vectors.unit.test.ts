import {
  decodeVector,
  encodeVector,
  usableVector,
  vectorBytes,
} from "@server/common/memory/vectors";
import { expect, test } from "bun:test";

test("a vector travels as base64 of its little-endian float32 values and decodes to the same bytes", () => {
  const vector = Float32Array.from([1, -0.5, 0.25, 3]);
  const bytes = vectorBytes(vector);
  expect(bytes.byteLength).toBe(16);
  const view = new DataView(bytes.buffer);
  expect([0, 4, 8, 12].map((offset) => view.getFloat32(offset, true))).toEqual([
    1, -0.5, 0.25, 3,
  ]);
  const encoded = encodeVector(vector);
  expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
  expect(decodeVector(encoded)).toEqual(bytes);
});

test("only a finite, non-zero vector of the stated width is usable", () => {
  const usable = vectorBytes(Float32Array.from([0.1, 0.2, 0.3]));
  expect(usableVector(usable, 3)).toBe(true);
  expect(usableVector(usable, 4)).toBe(false);
  expect(usableVector(vectorBytes(new Float32Array(3)), 3)).toBe(false);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY])
    expect(
      usableVector(vectorBytes(Float32Array.from([0.1, value, 0.3])), 3),
    ).toBe(false);
});
