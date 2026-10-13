// A commit carries each memory's vector as base64 of its little-endian float32
// values: the bytes libSQL stores in an `F32_BLOB` column, exact and compact.

const FLOAT_BYTES = 4;

/** A vector's `F32_BLOB` bytes: its float32 values, little-endian. */
export function vectorBytes(vector: r<Float32Array>): Uint8Array {
  const bytes = new Uint8Array(vector.length * FLOAT_BYTES);
  const view = new DataView(bytes.buffer);
  for (const [index, value] of vector.entries())
    view.setFloat32(index * FLOAT_BYTES, value, true);
  return bytes;
}

/** A vector as a commit carries it. */
export function encodeVector(vector: r<Float32Array>): string {
  return Buffer.from(vectorBytes(vector)).toString("base64");
}

/** A commit's vector as the `F32_BLOB` bytes it encodes. */
export function decodeVector(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, "base64"));
}

/**
 * Whether `bytes` is a usable vector of `dims` floats: a non-finite value or
 * an all-zero vector would make every cosine distance to it meaningless.
 */
export function usableVector(bytes: r<Uint8Array>, dims: number): boolean {
  if (bytes.byteLength !== dims * FLOAT_BYTES) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let normSquared = 0;
  for (let index = 0; index < dims; index++) {
    const value = view.getFloat32(index * FLOAT_BYTES, true);
    if (!Number.isFinite(value)) return false;
    normSquared += value * value;
  }
  return normSquared > 0 && Number.isFinite(normSquared);
}
